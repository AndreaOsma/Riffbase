"""Per-track Guitar Pro 7 documents: optimistic lock, validation, history, restore, roles."""
import importlib
import io
import os
import sqlite3
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]

_MODULES = (
    "app", "modules.constants", "modules.entitlements", "modules.db", "repositories.sqlite",
    "modules.auth", "modules.hooks", "routes.registry", "routes.auth", "modules.score_docs",
)


def gp7(payload: str) -> bytes:
    """Minimal zip — the server only checks the container signature."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        # Fecha fija: con writestr(nombre, …) el ZIP lleva la hora actual y dos llamadas que caían a
        # ambos lados de un tic de 2 s daban bytes distintos (test intermitente en CI).
        zf.writestr(zipfile.ZipInfo("Content/score.gpif", date_time=(2020, 1, 1, 0, 0, 0)), payload)
    return buf.getvalue()


class TrackDocTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = str(Path(self.tmp.name) / "riffbase.db")
        os.environ["RIFFBASE_DB_PATH"] = self.db_path
        os.environ["RIFFBASE_TRUSTED_AUTH_HEADER"] = ""
        os.environ["APP_RUNTIME"] = "selfhosted"
        os.environ.pop("SAAS_SEAT_LIMIT", None)
        if str(BACKEND_DIR) not in sys.path:
            sys.path.insert(0, str(BACKEND_DIR))
        for name in _MODULES:
            sys.modules.pop(name, None)
        self.mod = importlib.import_module("app")
        self.admin = self.mod.app.test_client()
        res = self.admin.post(
            "/api/auth/setup",
            json={"email": "admin@example.com", "name": "Admin", "password": "password1"},
        )
        assert res.status_code == 201, res.get_data(as_text=True)
        song = self.admin.post("/api/songs", json={"title": "Riff"})
        assert song.status_code in (200, 201), song.get_data(as_text=True)
        self.sid = song.get_json()["id"]
        arrs = self.admin.get(f"/api/songs/{self.sid}/arrangements").get_json()
        tracks = self.admin.get(f"/api/arrangements/{arrs[0]['id']}/tracks").get_json()
        self.tid = tracks[0]["id"]
        self.aid = arrs[0]["id"]

    def tearDown(self) -> None:
        os.environ.pop("RIFFBASE_TRUSTED_AUTH_HEADER", None)
        os.environ.pop("APP_RUNTIME", None)
        self.tmp.cleanup()

    def put(self, client, data: bytes, rev=None, **headers):
        h = {"Content-Type": "application/octet-stream", **headers}
        if rev is not None:
            h["X-Client-Revision"] = str(rev)
        return client.put(f"/api/arrangement-tracks/{self.tid}/doc", data=data, headers=h)

    def login_as(self, email: str, role: str):
        created = self.admin.post("/api/members", json={"email": email, "name": email.split("@")[0], "role": role})
        assert created.status_code in (200, 201), created.get_data(as_text=True)
        from werkzeug.security import generate_password_hash
        conn = sqlite3.connect(self.db_path)
        try:
            conn.execute("UPDATE band_members SET password_hash = ? WHERE email = ?",
                         (generate_password_hash("password1"), email))
            conn.commit()
        finally:
            conn.close()
        client = self.mod.app.test_client()
        assert client.post("/api/auth/login", json={"email": email, "password": "password1"}).status_code == 200
        return client

    def test_empty_doc_returns_204(self):
        res = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc")
        self.assertEqual(res.status_code, 204)
        self.assertEqual(res.headers["X-Revision"], "0")

    def test_roundtrip_and_track_listing(self):
        data = gp7("v1")
        res = self.put(self.admin, data, rev=0)
        self.assertEqual(res.status_code, 204)
        self.assertEqual(res.headers["X-Revision"], "1")
        got = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc")
        self.assertEqual(got.status_code, 200)
        self.assertEqual(got.data, data)
        self.assertIn("attachment", got.headers["Content-Disposition"])
        tracks = self.admin.get(f"/api/arrangements/{self.aid}/tracks").get_json()
        self.assertEqual(tracks[0]["doc_revision"], 1)

    def test_stale_revision_conflicts(self):
        self.assertEqual(self.put(self.admin, gp7("a"), rev=0).status_code, 204)
        res = self.put(self.admin, gp7("b"), rev=0)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.get_json()["server_revision"], 1)

    def test_rejects_non_gp7_and_oversize(self):
        self.assertEqual(self.put(self.admin, b"<score-partwise/>").status_code, 400)
        self.assertEqual(self.put(self.admin, b"").status_code, 400)
        big = b"PK\x03\x04" + b"\0" * (self.mod.app.config.get("MAX_CONTENT_LENGTH", 0) and 21 * 1024 * 1024)
        self.assertEqual(self.put(self.admin, big).status_code, 413)

    def test_unknown_track_404(self):
        res = self.admin.put("/api/arrangement-tracks/99999/doc", data=gp7("x"),
                             headers={"Content-Type": "application/octet-stream"})
        self.assertEqual(res.status_code, 404)

    def test_history_dedupe_restore_and_label(self):
        self.put(self.admin, gp7("one"), rev=0)
        self.put(self.admin, gp7("one"), rev=1)  # identical content: no new history row
        self.put(self.admin, gp7("two"), rev=2)
        hist = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc/history").get_json()
        self.assertEqual([h["revision"] for h in hist], [3, 1])
        self.assertEqual(hist[0]["author"], "Admin")
        oldest = hist[-1]["id"]
        blob = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc/history/{oldest}")
        self.assertEqual(blob.data, gp7("one"))
        res = self.admin.post(f"/api/arrangement-tracks/{self.tid}/doc/history/{oldest}/restore", json={"revision": 3})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json()["revision"], 4)
        self.assertEqual(self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc").data, gp7("one"))
        stale = self.admin.post(f"/api/arrangement-tracks/{self.tid}/doc/history/{oldest}/restore", json={"revision": 3})
        self.assertEqual(stale.status_code, 409)
        lab = self.admin.patch(f"/api/arrangement-tracks/{self.tid}/doc/history/{oldest}", json={"label": "  Bolo  marzo "})
        self.assertEqual(lab.get_json()["label"], "Bolo marzo")

    def test_history_pruned_but_labels_kept(self):
        from modules import score_docs
        self.put(self.admin, gp7("first"), rev=0, **{"X-Version-Label": "milestone%20%C3%B1"})
        rev = 1
        for i in range(score_docs.DOC_HISTORY_KEEP + 5):
            self.assertEqual(self.put(self.admin, gp7(f"n{i}"), rev=rev).status_code, 204)
            rev += 1
        hist = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc/history").get_json()
        self.assertEqual(len([h for h in hist if not h["label"]]), score_docs.DOC_HISTORY_KEEP)
        self.assertTrue(any(h["label"] == "milestone ñ" for h in hist))

    def test_history_entry_scoped_to_track(self):
        self.put(self.admin, gp7("one"), rev=0)
        hid = self.admin.get(f"/api/arrangement-tracks/{self.tid}/doc/history").get_json()[0]["id"]
        other = self.admin.post(f"/api/arrangements/{self.aid}/tracks", json={"instrument": "bass"})
        self.assertIn(other.status_code, (200, 201))
        other_tid = other.get_json()["id"]
        self.assertEqual(self.admin.get(f"/api/arrangement-tracks/{other_tid}/doc/history/{hid}").status_code, 404)

    def test_songs_list_flags_tab(self):
        row = next(r for r in self.admin.get("/api/songs").get_json() if r["id"] == self.sid)
        self.assertEqual(row["has_tab"], 0)
        self.put(self.admin, gp7("t"), rev=0)
        row = next(r for r in self.admin.get("/api/songs").get_json() if r["id"] == self.sid)
        self.assertEqual(row["has_tab"], 1)

    def test_duration_header_updates_song(self):
        self.put(self.admin, gp7("d"), rev=0, **{"X-Duration-Seconds": "187"})
        song = self.admin.get(f"/api/songs/{self.sid}").get_json()
        self.assertEqual(song.get("duration_seconds"), 187)

    def test_viewer_cannot_write_but_can_read(self):
        self.put(self.admin, gp7("v"), rev=0)
        viewer = self.login_as("viewer@example.com", "viewer")
        self.assertEqual(self.put(viewer, gp7("x"), rev=1).status_code, 403)
        self.assertEqual(viewer.get(f"/api/arrangement-tracks/{self.tid}/doc").status_code, 200)
        hid = viewer.get(f"/api/arrangement-tracks/{self.tid}/doc/history").get_json()[0]["id"]
        self.assertEqual(
            viewer.post(f"/api/arrangement-tracks/{self.tid}/doc/history/{hid}/restore", json={}).status_code, 403
        )

    def test_anonymous_blocked(self):
        anon = self.mod.app.test_client()
        self.assertIn(anon.get(f"/api/arrangement-tracks/{self.tid}/doc").status_code, (401, 403))

    def test_gpfile_rejects_unknown_bytes_and_sanitises_filename(self):
        url = f"/api/songs/{self.sid}/gpfile"
        bad = self.admin.put(url, data=b"#!/bin/sh\n", headers={"X-Filename": "x.gp"})
        self.assertEqual(bad.status_code, 400)
        gp5 = b"\x18FICHIER GUITAR PRO v5.00" + b"\0" * 40
        ok = self.admin.put(url, data=gp5, headers={"X-Filename": 'evil"; x=../../etc/ñ.gp5'})
        self.assertEqual(ok.status_code, 204)
        got = self.admin.get(url)
        disp = got.headers["Content-Disposition"]
        self.assertEqual(disp.count('"'), 2)
        self.assertNotIn("/", disp)
        self.assertNotIn(";", disp.split("filename=", 1)[1])
        self.assertEqual(got.data, gp5)


if __name__ == "__main__":
    unittest.main()
