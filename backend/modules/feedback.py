"""Beta feedback widget: emails the operator and files a Gitea issue.

Both channels are best-effort and independent of each other — a Gitea
outage shouldn't swallow the email, and vice versa. Either half silently
no-ops if its own config (RIFFBASE_FEEDBACK_EMAIL / _GITEA_TOKEN) is unset,
same pattern as the rest of this app's optional integrations.
"""
from __future__ import annotations

import json
import logging
import secrets
import urllib.error
import urllib.request
from html import escape as _escape

from modules.constants import (
    RIFFBASE_BAND_KEY,
    RIFFBASE_BAND_NAME,
    RIFFBASE_FEEDBACK_EMAIL,
    RIFFBASE_FEEDBACK_GITEA_REPO,
    RIFFBASE_FEEDBACK_GITEA_TOKEN,
    RIFFBASE_FEEDBACK_GITEA_URL,
)
from modules.mailer import branded_email_html, send_email

logger = logging.getLogger("riffbase-feedback")

_EXT_BY_MIME = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
}

# Keep in sync with the <select> options in feedback-widget.ts and the
# server-side allowlist in routes/registry.py's api_feedback.
_TYPE_LABELS = {
    "bug": "🐛 Bug",
    "idea": "💡 Idea",
    "ui": "🎨 UI/UX",
    "other": "💬 Other",
}


def _context_lines(reporter_email: str, page_url: str, user_agent: str) -> list[str]:
    return [
        f"Band: {RIFFBASE_BAND_NAME or '(unknown)'} ({RIFFBASE_BAND_KEY or '(unknown)'})",
        f"Reported by: {reporter_email or '(unknown)'}",
        f"Page: {page_url or '(unknown)'}",
        f"User agent: {user_agent or '(unknown)'}",
    ]


def _gitea(method: str, path: str, data: bytes, content_type: str, timeout: int = 10) -> dict:
    req = urllib.request.Request(
        f"{RIFFBASE_FEEDBACK_GITEA_URL}/api/v1/repos/{RIFFBASE_FEEDBACK_GITEA_REPO}/{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"token {RIFFBASE_FEEDBACK_GITEA_TOKEN}",
            "Content-Type": content_type,
            "User-Agent": "riffbase-backend/1.0 (+https://riffbase.org)",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def _multipart(field: str, filename: str, mime: str, raw: bytes) -> tuple[bytes, str]:
    boundary = secrets.token_hex(16)
    head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8")
    return head + raw + f"\r\n--{boundary}--\r\n".encode("utf-8"), f"multipart/form-data; boundary={boundary}"


def _log_gitea_error(what: str, e: Exception) -> None:
    if isinstance(e, urllib.error.HTTPError):
        logger.error("Gitea %s %s: %s", what, e.code, e.read()[:300])
    else:
        logger.error("Gitea %s failed: %s", what, e)


def send_feedback_email(
    message: str,
    reporter_email: str,
    page_url: str,
    user_agent: str,
    image_urls: list[str],
    feedback_type: str = "other",
) -> None:
    if not RIFFBASE_FEEDBACK_EMAIL:
        logger.warning("RIFFBASE_FEEDBACK_EMAIL not set — skipping feedback email")
        return
    context = _context_lines(reporter_email, page_url, user_agent)
    band_name = RIFFBASE_BAND_NAME or "Riffbase"
    type_label = _TYPE_LABELS.get(feedback_type, _TYPE_LABELS["other"])
    images_html = "".join(
        f'<br/><img src="{_escape(u)}" style="max-width:100%;border-radius:8px;margin-top:8px;" />'
        for u in image_urls
    )
    send_email(
        to=RIFFBASE_FEEDBACK_EMAIL,
        subject=f"[Feedback] {type_label} — {band_name}",
        html=branded_email_html(
            eyebrow=f"Beta feedback · {type_label}",
            title=f"New feedback from {band_name}",
            body=(
                f"{_escape(message).replace(chr(10), '<br/>')}"
                f"{images_html}"
                f"<br/><br/><span style=\"color:#71717a;font-size:13px;\">"
                f"{'<br/>'.join(_escape(l) for l in context)}</span>"
            ),
            cta_label="Open the band",
            cta_url=page_url or "https://riffbase.org",
            tagline="Tus reglas, tu rock.",
        ),
        text=message + "\n\n" + "\n".join(context) + ("\n\n" + "\n".join(image_urls) if image_urls else ""),
    )


def create_gitea_issue(
    message: str,
    reporter_email: str,
    page_url: str,
    user_agent: str,
    images: list[tuple[str, bytes]],
    feedback_type: str = "other",
) -> tuple[str | None, list[str]]:
    """Best-effort: files a Gitea issue with the screenshots as issue
    attachments (so the token needs write:issue only, never repo write).
    Returns (issue HTML URL or None, attachment URLs)."""
    if not RIFFBASE_FEEDBACK_GITEA_TOKEN:
        logger.warning("RIFFBASE_FEEDBACK_GITEA_TOKEN not set — skipping Gitea issue")
        return None, []
    band_name = RIFFBASE_BAND_NAME or "Riffbase"
    type_label = _TYPE_LABELS.get(feedback_type, _TYPE_LABELS["other"])
    context = [f"Type: {type_label}", *_context_lines(reporter_email, page_url, user_agent)]
    body = message.strip() + "\n\n---\n" + "\n".join(f"- {l}" for l in context)
    first_line = message.strip().splitlines()[0][:80] if message.strip() else ""
    title_prefix = f"[Beta feedback] [{type_label}] {band_name}"
    title = f"{title_prefix}: {first_line}" if first_line else title_prefix
    try:
        issue = _gitea("POST", "issues", json.dumps({"title": title, "body": body}).encode("utf-8"), "application/json")
    except Exception as e:  # noqa: BLE001 - never break the request
        _log_gitea_error("issue creation", e)
        return None, []

    number = issue.get("number")
    image_urls: list[str] = []
    for i, (mime, raw) in enumerate(images, start=1):
        data, content_type = _multipart("attachment", f"screenshot-{i}.{_EXT_BY_MIME.get(mime.lower(), 'png')}", mime, raw)
        try:
            asset = _gitea("POST", f"issues/{number}/assets", data, content_type, timeout=15)
        except Exception as e:  # noqa: BLE001
            _log_gitea_error("attachment upload", e)
            continue
        if asset.get("browser_download_url"):
            image_urls.append(asset["browser_download_url"])
    if image_urls:
        body += "\n\n" + "\n\n".join(f"![screenshot]({u})" for u in image_urls)
        try:
            _gitea("PATCH", f"issues/{number}", json.dumps({"body": body}).encode("utf-8"), "application/json")
        except Exception as e:  # noqa: BLE001
            _log_gitea_error("issue body update", e)
    return issue.get("html_url"), image_urls
