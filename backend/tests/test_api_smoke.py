"""Smoke tests for the Flask Studio API (in-memory SQLite, import app per test)."""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


BACKEND_DIR = Path(__file__).resolve().parents[1]


class StudioApiSmokeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        # Reimport the modules that cache DB_PATH/env at import time, so this
        # class binds to its own temp DB regardless of what other test classes
        # imported before it.
        for name in ("app", "modules.constants", "modules.db", "repositories.sqlite", "modules.auth", "modules.hooks", "routes.registry", "routes.auth"):
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()
        # /api now requires an authenticated member (native auth enforcement),
        # so create the first admin — this logs the test client in and the
        # session cookie persists across requests on this client.
        setup = self.client.post(
            "/api/auth/setup",
            json={"email": "smoke-admin@example.com", "name": "Smoke Admin", "password": "password1"},
        )
        assert setup.status_code == 201, f"setup failed: {setup.status_code} {setup.get_data(as_text=True)}"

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
            "modules.db",
            "repositories.sqlite",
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


class NativeAuthEnforcementTests(unittest.TestCase):
    """/api requires a session; a spoofed trusted header is ignored when the
    header is disabled (as it is on the public multi-tenant instances)."""

    _MODULES = ("app", "modules.constants", "modules.db", "repositories.sqlite", "modules.auth", "modules.hooks", "routes.registry", "routes.auth")

    def _fresh_app(self):
        for name in self._MODULES:
            sys.modules.pop(name, None)
        return importlib.import_module("app")

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["RIFFBASE_TRUSTED_AUTH_HEADER"] = ""  # public multi-tenant config

    def tearDown(self) -> None:
        os.environ.pop("RIFFBASE_TRUSTED_AUTH_HEADER", None)
        self.tmp.cleanup()

    def test_anonymous_api_is_rejected(self) -> None:
        client = self._fresh_app().app.test_client()
        self.assertEqual(client.get("/api/health").status_code, 200)  # public allowlist
        self.assertEqual(client.get("/api/members").status_code, 401)
        self.assertEqual(client.post("/api/songs", json={"title": "x"}).status_code, 401)

    def test_spoofed_trusted_header_is_ignored(self) -> None:
        client = self._fresh_app().app.test_client()
        headers = {"Cf-Access-Authenticated-User-Email": "attacker@evil.com"}
        self.assertEqual(client.get("/api/members", headers=headers).status_code, 401)
        self.assertEqual(client.post("/api/songs", json={"title": "x"}, headers=headers).status_code, 401)

    def test_sso_link_rejects_foreign_target(self) -> None:
        client = self._fresh_app().app.test_client()
        client.post(
            "/api/auth/setup",
            json={"email": "a@example.com", "name": "A", "password": "password1"},
        )
        evil = client.post("/api/auth/sso-link", json={"url": "https://evil.tld/?riffbase.org"})
        self.assertEqual(evil.status_code, 400)
        # Valid riffbase.org host: request_sso_token is unreachable in tests, so
        # the route falls back to returning the plain target URL (200).
        ok = client.post("/api/auth/sso-link", json={"url": "https://x.riffbase.org/"})
        self.assertEqual(ok.status_code, 200)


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


class InternalIsMemberAuthTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in ("app", "modules.constants", "modules.db", "repositories.sqlite", "modules.auth", "modules.hooks", "routes.registry", "routes.auth"):
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.client = self.mod.app.test_client()
        self.auth_routes = importlib.import_module("routes.auth")

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _ask(self, headers: dict[str, str] | None = None):
        return self.client.post(
            "/api/internal/is-member",
            json={"email": "someone@example.com"},
            headers=headers or {},
        )

    def test_hidden_on_instances_without_internal_token(self) -> None:
        with mock.patch.object(self.auth_routes, "RIFFBASE_INTERNAL_TOKEN", ""):
            self.assertEqual(self._ask({"X-Riffbase-Internal-Token": ""}).status_code, 404)

    def test_rejects_missing_or_wrong_token(self) -> None:
        with mock.patch.object(self.auth_routes, "RIFFBASE_INTERNAL_TOKEN", "s3cret"):
            self.assertEqual(self._ask().status_code, 401)
            self.assertEqual(self._ask({"X-Riffbase-Internal-Token": "nope"}).status_code, 401)

    def test_answers_with_correct_token(self) -> None:
        with mock.patch.object(self.auth_routes, "RIFFBASE_INTERNAL_TOKEN", "s3cret"):
            res = self._ask({"X-Riffbase-Internal-Token": "s3cret"})
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.get_json(), {"is_member": False})


if __name__ == "__main__":
    unittest.main()
