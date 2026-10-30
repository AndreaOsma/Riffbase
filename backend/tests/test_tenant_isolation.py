"""Multi-tenant / role isolation matrix.

Each riffbase band is its own instance, so "isolation" inside a tenant is the
role access-control matrix: a lower-privileged member must not be able to step
outside their role (ASVS V4 access control). These tests lock the boundaries
fixed in the 2026-09 audit (P2/P4) so they can't regress as riffbase scales.

Complements NativeAuthEnforcementTests (anonymous + spoofed trusted header) in
test_api_smoke.py; here every actor is authenticated, the question is *what they
may do*.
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
    "modules.auth", "modules.hooks", "routes.registry", "routes.auth",
)


class RoleIsolationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["RIFFBASE_DB_PATH"] = self.db_path
        # Public multi-tenant config: never trust an inbound identity header.
        os.environ["RIFFBASE_TRUSTED_AUTH_HEADER"] = ""
        # Role checks only. test_entitlements leaves APP_RUNTIME=saas and
        # SAAS_SEAT_LIMIT=2 bound inside modules.entitlements; that module
        # is imported lazily and would turn the third member into a 403.
        os.environ["APP_RUNTIME"] = "selfhosted"
        os.environ.pop("SAAS_SEAT_LIMIT", None)
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in _MODULES:
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        # First admin — logs this client in (session cookie persists).
        setup = self.admin_post_setup()
        assert setup.status_code == 201, setup.get_data(as_text=True)

    def tearDown(self) -> None:
        os.environ.pop("RIFFBASE_TRUSTED_AUTH_HEADER", None)
        os.environ.pop("APP_RUNTIME", None)
        self.tmp.cleanup()

    # --- helpers -----------------------------------------------------------
    def admin_post_setup(self):
        self.admin = self.mod.app.test_client()
        return self.admin.post(
            "/api/auth/setup",
            json={"email": "admin@example.com", "name": "Admin", "password": "password1"},
        )

    def _member_id(self, email: str):
        for row in self.admin.get("/api/members").get_json():
            if row["email"] == email:
                return row["id"]
        return None

    def _login_as(self, email: str, role: str):
        """Admin creates a member with `role`, we set a local password directly
        (riffbase.org central auth isn't reachable in tests), then log in on a
        fresh client and return it authenticated as that role."""
        created = self.admin.post(
            "/api/members", json={"email": email, "name": email.split("@")[0], "role": role}
        )
        assert created.status_code in (200, 201), \
            f"create {role} failed: {created.status_code} {created.get_data(as_text=True)}"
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
        assert login.status_code == 200, \
            f"login {role} failed: {login.status_code} {login.get_data(as_text=True)}"
        return client

    # --- the matrix --------------------------------------------------------
    def test_viewer_cannot_write(self):
        viewer = self._login_as("viewer@example.com", "viewer")
        self.assertEqual(viewer.post("/api/songs", json={"title": "x"}).status_code, 403)

    def test_member_cannot_manage_members(self):
        member = self._login_as("member@example.com", "member")
        res = member.post("/api/members", json={"email": "nope@example.com", "role": "member"})
        self.assertEqual(res.status_code, 403)

    def test_manager_can_add_member_but_not_admin(self):
        manager = self._login_as("manager@example.com", "manager")
        ok = manager.post("/api/members", json={"email": "newbie@example.com", "role": "member"})
        self.assertIn(ok.status_code, (200, 201))
        bad = manager.post("/api/members", json={"email": "evil@example.com", "role": "admin"})
        self.assertEqual(bad.status_code, 403)

    def test_manager_cannot_self_promote_to_admin(self):
        manager = self._login_as("manager2@example.com", "manager")
        mid = self._member_id("manager2@example.com")
        res = manager.patch(f"/api/members/{mid}", json={"role": "admin"})
        self.assertEqual(res.status_code, 403)

    def test_cannot_delete_last_admin(self):
        admin_id = self._member_id("admin@example.com")
        res = self.admin.delete(f"/api/members/{admin_id}")
        self.assertEqual(res.status_code, 409)


if __name__ == "__main__":
    unittest.main()
