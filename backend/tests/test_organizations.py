"""Tests for organization control-plane helpers."""
import importlib
import os
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


class OrganizationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["RIFFBASE_DB_PATH"] = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["APP_RUNTIME"] = "saas"
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for mod in (
            "app",
            "modules.constants",
            "modules.organizations",
            "modules.db",
            "repositories.sqlite",
        ):
            sys.modules.pop(mod, None)
        importlib.import_module("modules.constants")
        self.orgs = importlib.import_module("modules.organizations")
        from modules.db import db, init_db

        init_db()
        self.db = db

    def tearDown(self) -> None:
        self.tmp.cleanup()
        os.environ.pop("APP_RUNTIME", None)

    def test_create_org_and_band(self) -> None:
        with self.db() as conn:
            org = self.orgs.create_organization(
                conn,
                slug="local-test",
                name="Local Test",
                owner_email="owner@test.com",
                owner_name="Owner",
            )
            self.assertEqual(org["slug"], "local-test")
            band = self.orgs.add_organization_band(
                conn,
                org_id=int(org["id"]),
                band_key="band-a",
                band_name="Band A",
                instance_url="https://band-a.example.com",
            )
            self.assertEqual(band["band_key"], "band-a")
            report = self.orgs.organization_reporting(conn, int(org["id"]))
            self.assertEqual(report["bands_total"], 1)


if __name__ == "__main__":
    unittest.main()
