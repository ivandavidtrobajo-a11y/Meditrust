"""Unit tests for capture analysis retries, backoff and classification.

Run from the backend directory with:
    python -m unittest discover -s tests -v
"""
import os
import unittest
from unittest.mock import Mock, patch

import requests

from services import capture_analysis as analysis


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
