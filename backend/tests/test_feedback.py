"""Feedback → Gitea: screenshots go up as issue attachments, never as repo commits."""
import json
import sys
import unittest
from pathlib import Path
from unittest import mock

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from modules import feedback  # noqa: E402


class _Resp:
    def __init__(self, payload: dict) -> None:
        self._body = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self) -> "_Resp":
        return self

    def __exit__(self, *exc: object) -> bool:
        return False


class CreateGiteaIssueTests(unittest.TestCase):
    def setUp(self) -> None:
        patcher = mock.patch.multiple(
            feedback,
            RIFFBASE_FEEDBACK_GITEA_TOKEN="tok",
            RIFFBASE_FEEDBACK_GITEA_URL="https://gitea.example",
            RIFFBASE_FEEDBACK_GITEA_REPO="owner/repo",
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_screenshots_become_issue_attachments(self) -> None:
        calls: list[tuple[str, str, str, bytes]] = []

        def fake_urlopen(req, timeout):
            calls.append((req.get_method(), req.full_url, req.get_header("Content-type"), req.data))
            if req.get_method() == "POST" and req.full_url.endswith("/issues"):
                return _Resp({"number": 7, "html_url": "https://gitea.example/owner/repo/issues/7"})
            if req.full_url.endswith("/issues/7/assets"):
                return _Resp({"browser_download_url": "https://gitea.example/attachments/abc"})
            return _Resp({})

        with mock.patch.object(feedback.urllib.request, "urlopen", side_effect=fake_urlopen):
            url, images = feedback.create_gitea_issue(
                "It broke", "a@b.c", "https://x", "ua", [("image/png", b"\x89PNG")], "bug"
            )

        self.assertEqual(url, "https://gitea.example/owner/repo/issues/7")
        self.assertEqual(images, ["https://gitea.example/attachments/abc"])
        prefix = "https://gitea.example/api/v1/repos/owner/repo/"
        self.assertEqual(
            [(m, u.removeprefix(prefix)) for m, u, _, _ in calls],
            [("POST", "issues"), ("POST", "issues/7/assets"), ("PATCH", "issues/7")],
        )
        self.assertTrue(calls[1][2].startswith("multipart/form-data; boundary="))
        self.assertIn(b"\x89PNG", calls[1][3])
        self.assertIn("![screenshot](https://gitea.example/attachments/abc)", json.loads(calls[2][3])["body"])

    def test_without_token_nothing_is_sent(self) -> None:
        with mock.patch.object(feedback, "RIFFBASE_FEEDBACK_GITEA_TOKEN", ""), mock.patch.object(
            feedback.urllib.request, "urlopen"
        ) as urlopen:
            self.assertEqual(feedback.create_gitea_issue("x", "", "", "", [], "bug"), (None, []))
        urlopen.assert_not_called()


if __name__ == "__main__":
    unittest.main()
