"""Smoke tests for the Flask Studio API (in-memory SQLite, import app per test)."""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[1]


class StudioApiSmokeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        sys.modules.pop("app", None)
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_health_endpoint(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.get_json()["ok"])

    def test_transcription_from_file_requires_file(self) -> None:
        res = self.client.post("/api/transcription/from-file")
        self.assertEqual(res.status_code, 400)

    def test_transcription_job_create_requires_file(self) -> None:
        res = self.client.post("/api/transcription/jobs")
        self.assertEqual(res.status_code, 400)

    def test_transcription_job_get_unknown(self) -> None:
        res = self.client.get("/api/transcription/jobs/00000000-0000-4000-8000-000000000000")
        self.assertEqual(res.status_code, 404)

    def test_transcription_history_list(self) -> None:
        res = self.client.get("/api/transcription/history?limit=5")
        self.assertEqual(res.status_code, 200)
        self.assertIsInstance(res.get_json(), list)

    def test_songs_crud_related_flows(self) -> None:
        create = self.client.post("/api/songs", json={"title": "Smoke Song"})
        self.assertEqual(create.status_code, 201)
        sid = create.get_json()["id"]

        patch = self.client.patch(
            f"/api/songs/{sid}",
            json={"lyrics": "hola", "duration_seconds": 200, "bpm": 120},
        )
        self.assertEqual(patch.status_code, 200)

        img = self.client.post(
            f"/api/songs/{sid}/images",
            json={"image_url": "data:image/png;base64,SGVsbG8="},
        )
        self.assertEqual(img.status_code, 201)

        rec = self.client.post(
            f"/api/songs/{sid}/recordings",
            json={"label": "T1", "url": "data:audio/wav;base64,SGVsbG8="},
        )
        self.assertEqual(rec.status_code, 201)

    def test_setlists_and_events_flow(self) -> None:
        song = self.client.post("/api/songs", json={"title": "S1"})
        sid = song.get_json()["id"]

        set_create = self.client.post("/api/setlists", json={"title": "Set A"})
        self.assertEqual(set_create.status_code, 201)
        set_id = set_create.get_json()["id"]

        add_song = self.client.patch(f"/api/setlists/{set_id}", json={"add_song": sid})
        self.assertEqual(add_song.status_code, 200)

        event = self.client.post(
            "/api/events",
            json={
                "title": "Ensayo",
                "event_date": "2026-01-01",
                "event_type": "Rehearsal",
                "location": "Studio",
                "start_time": "19:00",
            },
        )
        self.assertEqual(event.status_code, 201)
        event_id = event.get_json()["id"]

        ev_delete = self.client.delete(f"/api/events/{event_id}")
        self.assertEqual(ev_delete.status_code, 200)

        set_delete = self.client.delete(f"/api/setlists/{set_id}")
        self.assertEqual(set_delete.status_code, 200)

    def test_sessions_and_telemetry_flow(self) -> None:
        session = self.client.post(
            "/api/sessions",
            json={"title": "Sesion 1", "session_date": "2026-01-01"},
        )
        self.assertEqual(session.status_code, 201)
        sid = session.get_json()["id"]

        photo = self.client.post(
            f"/api/sessions/{sid}/photos",
            json={"image_url": "data:image/jpeg;base64,SGVsbG8="},
        )
        self.assertEqual(photo.status_code, 201)

        telemetry = self.client.post(
            "/api/telemetry",
            json={"event": "pageview", "path": "/", "referrer": "", "target": "", "ts": "now"},
        )
        self.assertEqual(telemetry.status_code, 204)

        session_delete = self.client.delete(f"/api/sessions/{sid}")
        self.assertEqual(session_delete.status_code, 200)


class NativeAuthCookieTests(unittest.TestCase):
    """Setup/login must set a session cookie that browsers accept over plain HTTP."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        os.environ.pop("RIFFBASE_INSECURE_COOKIES", None)
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in (
            "app",
            "modules.constants",
            "modules.auth",
            "modules.hooks",
            "routes.registry",
            "routes.auth",
        ):
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_setup_then_login_sets_non_secure_cookie_on_http(self) -> None:
        setup = self.client.post(
            "/api/auth/setup",
            json={"email": "admin@example.com", "name": "Admin", "password": "password1"},
        )
        self.assertEqual(setup.status_code, 201)
        self.assertIn("riffbase_session", setup.headers.get("Set-Cookie", ""))
        self.assertNotIn("Secure", setup.headers.get("Set-Cookie", ""))

        me = self.client.get("/api/auth/me")
        self.assertEqual(me.status_code, 200)
        self.assertEqual(me.get_json()["email"], "admin@example.com")

        self.client.post("/api/auth/logout")
        login = self.client.post(
            "/api/auth/login",
            json={"email": "admin@example.com", "password": "password1"},
        )
        self.assertEqual(login.status_code, 200)
        self.assertIn("riffbase_session", login.headers.get("Set-Cookie", ""))
        self.assertNotIn("Secure", login.headers.get("Set-Cookie", ""))

        me2 = self.client.get("/api/auth/me")
        self.assertEqual(me2.status_code, 200)


class SpaStaticServingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        static = Path(self.tmp.name) / "static"
        static.mkdir()
        (static / "index.html").write_text("<!doctype html><title>riffbase</title>", encoding="utf-8")
        (static / "asset.txt").write_text("ok", encoding="utf-8")
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["RIFFBASE_STATIC_DIR"] = str(static)
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in ("app", "modules.spa", "modules.constants", "modules.hooks", "routes.registry"):
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()

    def tearDown(self) -> None:
        os.environ.pop("RIFFBASE_STATIC_DIR", None)
        self.tmp.cleanup()

    def test_serves_index_and_assets(self) -> None:
        index = self.client.get("/")
        self.assertEqual(index.status_code, 200)
        self.assertIn(b"riffbase", index.data)

        asset = self.client.get("/asset.txt")
        self.assertEqual(asset.status_code, 200)
        self.assertEqual(asset.data, b"ok")

        spa = self.client.get("/songs/1")
        self.assertEqual(spa.status_code, 200)
        self.assertIn(b"riffbase", spa.data)

        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertTrue(health.get_json()["ok"])


if __name__ == "__main__":
    unittest.main()
