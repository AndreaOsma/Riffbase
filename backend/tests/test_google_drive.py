"""Tests for Google Drive URL parsing."""
import importlib
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


class GoogleDriveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        cls.mod = importlib.import_module("modules.google_drive")

    def test_parse_drive_url(self) -> None:
        fid = self.mod.parse_drive_file_id("https://drive.google.com/file/d/abc123XYZ/view")
        self.assertEqual(fid, "abc123XYZ")

    def test_parse_drive_scheme(self) -> None:
        fid = self.mod.parse_drive_file_id("drive://abc123XYZ")
        self.assertEqual(fid, "abc123XYZ")


if __name__ == "__main__":
    unittest.main()
