"""Unit tests for capture analysis retries, backoff and classification.

Run from the backend directory with:
    python -m unittest discover -s tests -v
"""
import os
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

import requests

from services import capture_analysis as analysis


class FakeCollection:
    def __init__(self):
        self.updates = []
        self.inserted = []
        self.find_result = []
        self.find_one_result = None

    def insert_one(self, document):
        self.inserted.append(document)
        return SimpleNamespace(inserted_id="507f1f77bcf86cd799439099")

    def update_one(self, query, update):
        self.updates.append((query, update))
        return SimpleNamespace(modified_count=1)

    def find(self, *args, **kwargs):
        return list(self.find_result)

    def find_one(self, *args, **kwargs):
        return self.find_one_result


class FakeDatabase:
    def __init__(self):
        self.collections = {}

    def __getitem__(self, name):
        return self.collections.setdefault(name, FakeCollection())

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]


class FakeGridFS:
    def __init__(self, database, bucket_name=None):
        pass

    def open_download_stream(self, object_id):
        return SimpleNamespace(read=lambda: b"img", metadata={"content_type": "image/jpeg"}, close=lambda: None)


def fake_response(status_code, payload=None, headers=None):
    response = Mock()
    response.status_code = status_code
    response.ok = 200 <= status_code < 300
    response.headers = headers or {}
    response.json.return_value = payload or {}
    response.text = str(payload or {})

    def raise_for_status():
        if not response.ok:
            raise requests.HTTPError(f"HTTP {status_code}", response=response)

    response.raise_for_status.side_effect = raise_for_status
    return response


GEMINI_OK = {
    "candidates": [
        {"content": {"parts": [{"text": '{"readings":{},"image_quality":"readable"}'}]}}
    ]
}


class CallProviderRetryTests(unittest.TestCase):
    def test_gemini_retries_transient_503_and_succeeds(self):
        responses = [
            fake_response(503, {"error": "high demand"}),
            fake_response(503, {"error": "high demand"}),
            fake_response(200, GEMINI_OK),
        ]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=responses) as post, \
             patch.object(analysis.time, "sleep") as sleep:
            content, raw = analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(post.call_count, 3)
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [1.5, 3.0])
        self.assertIn('"image_quality":"readable"', content)
        self.assertEqual(raw, GEMINI_OK)

    def test_gemini_honors_retry_after_capped(self):
        responses = [
            fake_response(429, {"error": "rate"}, headers={"Retry-After": "30"}),
            fake_response(200, GEMINI_OK),
        ]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=responses), \
             patch.object(analysis.time, "sleep") as sleep:
            analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(sleep.call_args_list[0].args[0], 10.0)

    def test_gemini_returns_last_503_for_job_level_retry(self):
        responses = [fake_response(503, {"error": "unavailable"}) for _ in range(3)]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=responses) as post, \
             patch.object(analysis.time, "sleep"):
            with self.assertRaises(requests.HTTPError) as raised:
                analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(post.call_count, 3)
        self.assertEqual(raised.exception.response.status_code, 503)

    def test_quota_exhausted_429_is_not_retried_inline(self):
        quota = {
            "error": {
                "code": 429,
                "message": "You exceeded your current quota, please check your plan and billing details.",
            }
        }
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=[fake_response(429, quota)]) as post, \
             patch.object(analysis.time, "sleep") as sleep:
            with self.assertRaises(requests.HTTPError) as raised:
                analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(post.call_count, 1)
        sleep.assert_not_called()
        self.assertEqual(raised.exception.response.status_code, 429)

    def test_timeout_is_not_retried_inline(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=requests.Timeout("late")) as post, \
             patch.object(analysis.time, "sleep") as sleep:
            with self.assertRaises(requests.Timeout):
                analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(post.call_count, 1)
        sleep.assert_not_called()

    def test_connection_error_is_retried(self):
        responses = [
            requests.ConnectionError("reset"),
            fake_response(200, GEMINI_OK),
        ]
        with patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False), \
             patch.object(analysis.requests, "post", side_effect=responses) as post, \
             patch.object(analysis.time, "sleep") as sleep:
            analysis.call_provider("gemini", "gemini-3.5-flash", b"img", "image/jpeg")

        self.assertEqual(post.call_count, 2)
        self.assertEqual(sleep.call_args_list[0].args[0], 1.5)


class RetryScheduleTests(unittest.TestCase):
    def test_default_max_attempts_and_delays(self):
        names = [
            "CAPTURE_ANALYSIS_MAX_ATTEMPTS",
            "CAPTURE_ANALYSIS_RETRY_BASE_SECONDS",
            "CAPTURE_ANALYSIS_RETRY_MAX_SECONDS",
            "CAPTURE_PROVIDER_HTTP_ATTEMPTS",
        ]
        with patch.dict(os.environ, {name: "" for name in names}, clear=False):
            for name in names:
                os.environ.pop(name, None)
            self.assertEqual(analysis._max_attempts(), 6)
            self.assertEqual(analysis._provider_http_attempts(), 3)
            self.assertEqual(
                [analysis._retry_delay_seconds(attempt) for attempt in range(1, 7)],
                [15.0, 30.0, 60.0, 120.0, 120.0, 120.0],
            )
            self.assertLess(
                sum(analysis._retry_delay_seconds(attempt) for attempt in range(1, 6)),
                6 * 60,
            )

    def test_retry_delay_env_overrides_and_clamps(self):
        env = {
            "CAPTURE_ANALYSIS_RETRY_BASE_SECONDS": "20",
            "CAPTURE_ANALYSIS_RETRY_MAX_SECONDS": "50",
        }
        with patch.dict(os.environ, env, clear=False):
            self.assertEqual(analysis._retry_delay_seconds(1), 20.0)
            self.assertEqual(analysis._retry_delay_seconds(2), 40.0)
            self.assertEqual(analysis._retry_delay_seconds(3), 50.0)


    def test_long_retry_schedule_defaults(self):
        names = [
            "CAPTURE_ANALYSIS_QUOTA_RETRY_SECONDS",
            "CAPTURE_ANALYSIS_LONG_RETRY_BASE_SECONDS",
            "CAPTURE_ANALYSIS_LONG_RETRY_MAX_SECONDS",
            "CAPTURE_ANALYSIS_LONG_RETRY_HOURS",
        ]
        with patch.dict(os.environ, {name: "" for name in names}, clear=False):
            for name in names:
                os.environ.pop(name, None)
            self.assertEqual(analysis._long_retry_max_hours(), 24.0)
            self.assertEqual(
                [analysis._long_retry_delay_seconds(attempt, quota=True) for attempt in range(1, 5)],
                [900.0, 1800.0, 1800.0, 1800.0],
            )
            self.assertEqual(
                [analysis._long_retry_delay_seconds(attempt) for attempt in range(1, 5)],
                [300.0, 600.0, 1200.0, 1800.0],
            )


class ProviderFailureStateTests(unittest.TestCase):
    def _job(self, attempts=5, max_attempts=6, age=timedelta(0)):
        return {
            "_id": "job-1",
            "patient_id": "patient-1",
            "gridfs_id": "507f1f77bcf86cd799439011",
            "filename": "captura.jpeg",
            "provider": "gemini",
            "model": "gemini-3.5-flash",
            "status": "processing",
            "attempts": attempts,
            "max_attempts": max_attempts,
            "created_at": datetime.now(timezone.utc) - age,
        }

    def _process_with_error(self, job, response):
        database = FakeDatabase()
        error = requests.HTTPError(f"HTTP {response.status_code}", response=response)
        with patch.object(analysis, "get_db", return_value=database), \
             patch.object(analysis, "GridFSBucket", FakeGridFS), \
             patch.object(analysis, "call_provider", side_effect=error), \
             patch.object(analysis, "_report_analysis_incident"):
            analysis.CaptureAnalysisManager().process(job)
        return database

    def test_quota_error_after_fast_attempts_keeps_retrying_with_long_delay(self):
        quota = fake_response(429, {"error": {"message": "You exceeded your current quota, check your plan and billing details."}})
        database = self._process_with_error(self._job(), quota)

        job_update = database["capture_analysis_jobs"].updates[-1][1]["$set"]
        record_update = database["patient_capture_records"].updates[-1][1]["$set"]
        self.assertEqual(job_update["status"], "retry")
        self.assertEqual(job_update["attempts"], 6)
        self.assertEqual(job_update["last_error_code"], "provider_rate_limited")
        delay = (job_update["next_attempt_at"] - job_update["updated_at"]).total_seconds()
        self.assertEqual(delay, 900.0)
        self.assertEqual(record_update["analysis_status"], "retrying")

    def test_server_error_after_fast_attempts_keeps_retrying(self):
        unavailable = fake_response(503, {"error": {"message": "high demand"}})
        database = self._process_with_error(self._job(), unavailable)

        job_update = database["capture_analysis_jobs"].updates[-1][1]["$set"]
        self.assertEqual(job_update["status"], "retry")
        delay = (job_update["next_attempt_at"] - job_update["updated_at"]).total_seconds()
        self.assertEqual(delay, 300.0)
        self.assertEqual(database["patient_capture_records"].updates[-1][1]["$set"]["analysis_status"], "retrying")

    def test_transient_failure_outside_grace_window_is_final(self):
        unavailable = fake_response(503, {"error": {"message": "high demand"}})
        database = self._process_with_error(self._job(age=timedelta(hours=25)), unavailable)

        job_update = database["capture_analysis_jobs"].updates[-1][1]["$set"]
        self.assertEqual(job_update["status"], "failed")
        self.assertNotIn("next_attempt_at", job_update)
        self.assertEqual(database["patient_capture_records"].updates[-1][1]["$set"]["analysis_status"], "analysis_failed")

    def test_permanent_provider_error_is_final_immediately(self):
        unauthorized = fake_response(401, {"error": {"message": "invalid key"}})
        database = self._process_with_error(self._job(attempts=0), unauthorized)

        job_update = database["capture_analysis_jobs"].updates[-1][1]["$set"]
        self.assertEqual(job_update["status"], "failed")
        self.assertEqual(job_update["last_error_code"], "provider_auth_error")
        self.assertEqual(database["patient_capture_records"].updates[-1][1]["$set"]["analysis_status"], "analysis_failed")

    def test_requeue_failed_transient_jobs_within_window(self):
        database = FakeDatabase()
        job = self._job()
        job["status"] = "failed"
        job["last_error_code"] = "provider_rate_limited"
        database["capture_analysis_jobs"].find_result = [job]
        database["patient_capture_records"].find_one_result = {"analysis_status": "analysis_failed"}

        with patch.object(analysis, "get_db", return_value=database):
            requeued = analysis.CaptureAnalysisManager().requeue_failed_transient()

        self.assertEqual(requeued, 1)
        job_update = database["capture_analysis_jobs"].updates[-1][1]["$set"]
        self.assertEqual(job_update["status"], "retry")
        delay = (job_update["next_attempt_at"] - job_update["updated_at"]).total_seconds()
        self.assertEqual(delay, 900.0)
        self.assertEqual(database["patient_capture_records"].updates[-1][1]["$set"]["analysis_status"], "retrying")

    def test_requeue_skips_jobs_whose_capture_is_no_longer_failed(self):
        database = FakeDatabase()
        job = self._job()
        job["status"] = "failed"
        job["last_error_code"] = "provider_server_error"
        database["capture_analysis_jobs"].find_result = [job]
        database["patient_capture_records"].find_one_result = {"analysis_status": "needs_review"}

        with patch.object(analysis, "get_db", return_value=database):
            requeued = analysis.CaptureAnalysisManager().requeue_failed_transient()

        self.assertEqual(requeued, 0)
        self.assertEqual(database["capture_analysis_jobs"].updates, [])
        self.assertEqual(database["patient_capture_records"].updates, [])

    def test_requeue_skips_jobs_that_already_have_an_active_attempt(self):
        database = FakeDatabase()
        job = self._job()
        job["status"] = "failed"
        job["last_error_code"] = "provider_rate_limited"
        database["capture_analysis_jobs"].find_result = [job]
        database["capture_analysis_jobs"].find_one_result = {"status": "retry"}
        database["patient_capture_records"].find_one_result = {"analysis_status": "analysis_failed"}

        with patch.object(analysis, "get_db", return_value=database):
            requeued = analysis.CaptureAnalysisManager().requeue_failed_transient()

        self.assertEqual(requeued, 0)
        self.assertEqual(database["capture_analysis_jobs"].updates, [])
        self.assertEqual(database["patient_capture_records"].updates, [])


class ClassificationTests(unittest.TestCase):
    def test_readable_with_uncertainties_needs_review(self):
        state, reasons = analysis.classify(
            {"systolic_bp": 115, "diastolic_bp": 84},
            "readable",
            ["La hora exacta no es visible"],
        )
        self.assertEqual(state, "needs_review")
        self.assertEqual(reasons, ["La hora exacta no es visible"])

    def test_unreadable_image_is_analysis_failed(self):
        state, reasons = analysis.classify({}, "unreadable", [])
        self.assertEqual(state, "analysis_failed")
        self.assertTrue(reasons)

    def test_readable_without_uncertainties_and_without_rules_needs_review(self):
        with patch.dict(os.environ, {"SMARTWATCH_CLINICAL_RULES_JSON": "{}"}, clear=False):
            state, reasons = analysis.classify({"systolic_bp": 115}, "readable", [])
        self.assertEqual(state, "needs_review")
        self.assertEqual(reasons, ["No hay criterios clínicos aprobados configurados."])


if __name__ == "__main__":
    unittest.main()
