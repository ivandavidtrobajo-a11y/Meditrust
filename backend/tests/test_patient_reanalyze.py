"""Tests for patient-initiated capture reanalysis endpoint."""
import unittest
from datetime import datetime, timezone
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient


with patch("database.mongodb.get_db", return_value=MagicMock()):
    import main as backend_main


class FakeCollection:
    def __init__(self, find_one_results=None):
        self.find_one_results = list(find_one_results or [])

    def find_one(self, *args, **kwargs):
        if self.find_one_results:
            return self.find_one_results.pop(0)
        return None


class FakeDatabase:
    def __init__(self, **collections):
        self.collections = collections

    def __getitem__(self, name):
        return self.collections.get(name, FakeCollection())

    def __getattr__(self, name):
        if name.startswith("_"):
            raise AttributeError(name)
        return self[name]


class PatientReanalyzeEndpointTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(backend_main.app)
        backend_main.app.dependency_overrides[backend_main.get_current_user] = lambda: {
            "_id": "patient-1",
            "role": "embarazada",
        }
        self.addCleanup(backend_main.app.dependency_overrides.pop, backend_main.get_current_user, None)

    def _call(self, database, enqueue=None):
        manager = MagicMock()
        manager.enqueue.return_value = "job-1"
        if enqueue is not None:
            manager.enqueue.side_effect = enqueue
        with patch.object(backend_main, "get_db", return_value=database), \
             patch.object(backend_main, "capture_analysis_manager", manager):
            response = self.client.post("/patient-captures/patient-1/cap-1/reanalyze")
        return response, manager

    def test_transient_provider_failure_can_be_retried_by_patient(self):
        database = FakeDatabase(
            patient_capture_records=FakeCollection([{"gridfs_id": "cap-1", "original_filename": "captura.jpeg"}]),
            capture_analysis_jobs=FakeCollection([None]),
            capture_analysis_runs=FakeCollection([{"error_code": "provider_rate_limited", "status": "provider_error"}]),
        )
        response, manager = self._call(database)

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json(), {"job_id": "job-1", "status": "queued"})
        manager.enqueue.assert_called_once()
        args, kwargs = manager.enqueue.call_args
        self.assertEqual(args[:3], ("patient-1", "cap-1", "captura.jpeg"))
        self.assertEqual(kwargs.get("job_type"), "manual_reanalysis")

    def test_active_analysis_returns_conflict(self):
        database = FakeDatabase(
            patient_capture_records=FakeCollection([{"gridfs_id": "cap-1"}]),
            capture_analysis_jobs=FakeCollection([{"status": "retry"}]),
            capture_analysis_runs=FakeCollection([]),
        )
        response, manager = self._call(database)

        self.assertEqual(response.status_code, 409)
        self.assertIn("ya está en curso", response.json()["detail"])
        manager.enqueue.assert_not_called()

    def test_unreadable_image_failure_is_not_retryable(self):
        database = FakeDatabase(
            patient_capture_records=FakeCollection([{"gridfs_id": "cap-1"}]),
            capture_analysis_jobs=FakeCollection([None]),
            capture_analysis_runs=FakeCollection([{"error_code": None, "status": "analysis_failed"}]),
        )
        response, manager = self._call(database)

        self.assertEqual(response.status_code, 400)
        self.assertIn("no se pudo leer", response.json()["detail"])
        manager.enqueue.assert_not_called()

    def test_missing_capture_returns_not_found(self):
        database = FakeDatabase(patient_capture_records=FakeCollection([None]))
        response, manager = self._call(database)

        self.assertEqual(response.status_code, 404)
        manager.enqueue.assert_not_called()

    def test_other_patient_cannot_retry_capture(self):
        backend_main.app.dependency_overrides[backend_main.get_current_user] = lambda: {
            "_id": "patient-2",
            "role": "embarazada",
        }
        database = FakeDatabase(patient_capture_records=FakeCollection([{"gridfs_id": "cap-1"}]))
        response, manager = self._call(database)

        self.assertEqual(response.status_code, 403)
        manager.enqueue.assert_not_called()


class IsoUtcTests(unittest.TestCase):
    def test_naive_mongo_datetime_is_marked_as_utc(self):
        naive = datetime(2026, 12, 22, 0, 46, 26, 998000)
        self.assertEqual(backend_main._iso_utc(naive), "2026-12-22T00:46:26.998000+00:00")

    def test_aware_datetime_keeps_its_offset_and_other_values_pass_through(self):
        aware = datetime(2026, 12, 22, 0, 46, 26, tzinfo=timezone.utc)
        self.assertEqual(backend_main._iso_utc(aware), "2026-12-22T00:46:26+00:00")
        self.assertIsNone(backend_main._iso_utc(None))
        self.assertEqual(backend_main._iso_utc("texto"), "texto")


if __name__ == "__main__":
    unittest.main()
