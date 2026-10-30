"""Cross-organization isolation on the SaaS control plane.

Every /api/org/<id>/… and /api/org/bands/<id>/… check must be scoped to *that*
organization: being org_owner of A must not grant anything on B. Before the fix,
require_org_role() looked at the caller's first membership and ignored the id in
the URL, so any org admin could read or modify every other organization.
"""
import importlib
import os
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]

_MODULES = (
    "app", "modules.constants", "modules.entitlements", "modules.db", "repositories.sqlite",
    "modules.auth", "modules.hooks", "modules.organizations", "routes.registry", "routes.auth",
    "routes.organizations", "modules.extensions",
)


class OrgIsolationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["RIFFBASE_DB_PATH"] = self.db_path
        os.environ["RIFFBASE_TRUSTED_AUTH_HEADER"] = ""
        os.environ["APP_RUNTIME"] = "saas"
        os.environ["SAAS_CONTROL_PLANE"] = "1"
        os.environ.pop("SAAS_SEAT_LIMIT", None)
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in _MODULES:
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.alice = self.mod.app.test_client()
        setup = self.alice.post(
            "/api/auth/setup",
            json={"email": "alice@example.com", "name": "Alice", "password": "password1"},
        )
        assert setup.status_code == 201, setup.get_data(as_text=True)
        self.bob = self._login_as("bob@example.com")

        res = self.alice.post("/api/org", json={"slug": "org-alice", "name": "Org Alice"})
        assert res.status_code == 201, res.get_data(as_text=True)
        self.org_a = res.get_json()["id"]
        res = self.bob.post("/api/org", json={"slug": "org-bob", "name": "Org Bob"})
        assert res.status_code == 201, res.get_data(as_text=True)
        self.org_b = res.get_json()["id"]
        res = self.bob.post(
            f"/api/org/{self.org_b}/bands",
            json={"band_key": "bob-band", "band_name": "Bob Band", "instance_url": "https://bob-band.example.com"},
        )
        assert res.status_code == 201, res.get_data(as_text=True)
        self.band_b = res.get_json()["id"]

    def tearDown(self) -> None:
        for key in ("RIFFBASE_TRUSTED_AUTH_HEADER", "APP_RUNTIME", "SAAS_CONTROL_PLANE"):
            os.environ.pop(key, None)
        self.tmp.cleanup()

    def _login_as(self, email: str):
        created = self.alice.post("/api/members", json={"email": email, "name": email.split("@")[0], "role": "admin"})
        assert created.status_code in (200, 201), created.get_data(as_text=True)
        from werkzeug.security import generate_password_hash
        conn = sqlite3.connect(self.db_path)
        try:
            conn.execute(
                "UPDATE band_members SET password_hash = ? WHERE email = ?",
                (generate_password_hash("password1"), email),
            )
            conn.commit()
        finally:
            conn.close()
        client = self.mod.app.test_client()
        login = client.post("/api/auth/login", json={"email": email, "password": "password1"})
        assert login.status_code == 200, login.get_data(as_text=True)
        return client

    def test_owner_can_use_own_org(self):
        self.assertEqual(self.bob.get(f"/api/org/{self.org_b}").status_code, 200)
        self.assertEqual(self.bob.get(f"/api/org/{self.org_b}/reporting").status_code, 200)

    def test_cannot_read_other_org(self):
        self.assertEqual(self.alice.get(f"/api/org/{self.org_b}").status_code, 403)
        self.assertEqual(self.alice.get(f"/api/org/{self.org_b}/reporting").status_code, 403)

    def test_cannot_add_band_or_member_to_other_org(self):
        res = self.alice.post(
            f"/api/org/{self.org_b}/bands",
            json={"band_key": "evil", "band_name": "Evil", "instance_url": "https://evil.example.com"},
        )
        self.assertEqual(res.status_code, 403)
        res = self.alice.post(f"/api/org/{self.org_b}/members", json={"email": "alice@example.com", "role": "org_admin"})
        self.assertEqual(res.status_code, 403)

    def test_cannot_touch_other_orgs_bands(self):
        res = self.alice.patch(f"/api/org/bands/{self.band_b}/status", json={"status": "archived"})
        self.assertEqual(res.status_code, 403)
        self.assertEqual(self.alice.post(f"/api/org/bands/{self.band_b}/sync").status_code, 403)
        report = self.bob.get(f"/api/org/{self.org_b}/reporting").get_json()
        self.assertEqual(report["bands_total"], 1)


if __name__ == "__main__":
    unittest.main()
