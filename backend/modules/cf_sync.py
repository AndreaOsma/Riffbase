"""Cloudflare Account API: Access / Zero Trust *directory* users (list + create).

This uses CF_ACCESS_API_TOKEN (server only). It is unrelated to a browser “logging in”:

- **Directory user** (this module): the Public API can list/POST `…/access/users` for the
  account. The Studio uses that for sync and “Crear en Cloudflare Access”.

- **Who may open the app URL** is still decided in Zero Trust (application policy + IdP). If
  a user is not allowed there, they never reach the backend (no `Cf-Access-Authenticated-User-Email`).

- **Roster in SQLite** (`band_members`) is also filled on each request from Access headers
  (see `hooks.auto_register_cloudflare_member`) and by manual / sync in the app.

Paginated list client and single-user create live below.
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from flask import abort

from modules.constants import (
    CF_ACCESS_ACCOUNT_ID,
    CF_ACCESS_API_TOKEN,
    CF_ACCESS_MANAGED_POLICY_NAME,
    CF_ACCESS_POLICY_APPEND_ONLY,
    CF_ACCESS_STUDIO_DOMAIN,
    CF_ACCESS_USERS_URL,
)


def access_user_email_from_row(user: dict) -> str:
    """Return normalized email for a Zero Trust Access user object.

    The public API usually exposes *email*; some IdP shapes nest under *identity* or use *login_email*.
    """
    if not isinstance(user, dict):
        return ""
    for key in ("email", "login_email", "login", "user_email", "userEmail"):
        raw = user.get(key)
        if isinstance(raw, str) and "@" in raw:
            return raw.strip().lower()
    ident = user.get("identity")
    if isinstance(ident, dict):
        for key in ("email", "login", "name"):
            raw = ident.get(key)
            if isinstance(raw, str) and "@" in raw:
                return raw.strip().lower()
    return ""


def _looks_like_addr(v: str) -> bool:
    t = (v or "").strip()
    return "@" in t and " " not in t and len(t) < 200


def access_user_display_name(user: dict) -> str | None:
    if not isinstance(user, dict):
        return None
    for key in ("name", "display_name", "userName", "user_name"):
        n = user.get(key)
        if not isinstance(n, str) or not n.strip():
            continue
        s = n.strip()
        if not _looks_like_addr(s):
            return s
    ident = user.get("identity")
    if isinstance(ident, dict):
        n = ident.get("name")
        if isinstance(n, str) and n.strip() and not _looks_like_addr(n.strip()):
            return n.strip()
    return None


def _access_users_list_url(
    base: str, page: int, per_page: int, email: str | None = None
) -> str:
    p = urlparse(base)
    q: dict[str, str] = dict(parse_qsl(p.query, keep_blank_values=True))
    if email and str(email).strip():
        q["email"] = str(email).strip().lower()
    else:
        q.pop("email", None)
    q["page"] = str(max(1, page))
    q["per_page"] = str(max(1, min(100, per_page)))
    new_query = urlencode(list(q.items()))
    return urlunparse((p.scheme, p.netloc, p.path, p.params, new_query, p.fragment))


def fetch_cloudflare_access_users(logger: logging.Logger) -> list[dict]:
    account_id = CF_ACCESS_ACCOUNT_ID
    token = CF_ACCESS_API_TOKEN
    if not account_id or not token:
        abort(400, description="Cloudflare Access sync is not configured")
    base = CF_ACCESS_USERS_URL or f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/users"
    per_page = 100
    all_rows: list[dict] = []
    page = 1
    max_safety_pages = 2000
    while page <= max_safety_pages:
        url = _access_users_list_url(base, page, per_page)
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            err_body = b""
            try:
                err_body = exc.read() or b""
            except Exception:
                pass
            if page > 1 and exc.code in (400, 404, 422):
                logger.warning(
                    "cloudflare_access_users_page_out_of_range",
                    extra={"page": page, "code": exc.code, "body_prefix": (err_body[:200] or b"").decode("utf-8", "replace")},
                )
                break
            logger.warning(
                "cloudflare_access_users_http_error",
                extra={"page": page, "code": exc.code, "body_prefix": (err_body[:400] or b"").decode("utf-8", "replace")},
            )
            if exc.code == 401:
                abort(401, description="Cloudflare API token is invalid or expired (check CF_ACCESS_API_TOKEN).")
            if exc.code == 403:
                abort(403, description="API token cannot list Zero Trust/Access users (account or missing read permissions).")
            if exc.code == 404:
                abort(404, description="URL or CF_ACCESS_ACCOUNT_ID is incorrect (check Access users API documentation).")
            abort(exc.code, description=f"cloudflare_api_error_{exc.code}")
        except urllib.error.URLError:
            abort(502, description="cloudflare_access_unreachable")
        except ValueError:
            abort(502, description="cloudflare_access_invalid_response")
        if not payload.get("success"):
            msg = "cloudflare_access_sync_failed"
            if isinstance(payload, dict):
                msg = _message_from_v4_error_payload(payload)
            abort(502, description=msg)
        result = payload.get("result")
        if not isinstance(result, list):
            abort(502, description="cloudflare_access_invalid_result")
        all_rows.extend(result)
        rinfo = payload.get("result_info") or {}
        total_pages = rinfo.get("total_pages")
        if total_pages is not None:
            try:
                if page >= int(total_pages):
                    break
            except (TypeError, ValueError):
                pass
        if not result:
            break
        if total_pages is None and len(result) < per_page:
            break
        page += 1
    return all_rows


def verify_cloudflare_access_user_visible_via_api(
    logger: logging.Logger, *, email: str
) -> dict:
    """GET the same /access/users?email=… the dashboard uses. Never abort; for diagnostics.

    If count > 0, the user exists in this account *according to the Public API* — if the UI
    is empty, you are in the wrong Cloudflare org/account, or a dashboard filter is hiding
    the row, not "create failed" from our POST.
    """
    account_id = CF_ACCESS_ACCOUNT_ID
    token = CF_ACCESS_API_TOKEN
    e = (email or "").strip().lower()
    if not account_id or not token or "@" not in e:
        return {
            "ok": False,
            "count": 0,
            "user_ids": [],
            "emails_matched": [],
            "error": "not_configured",
        }
    base = CF_ACCESS_USERS_URL or f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/users"
    url = _access_users_list_url(base, 1, 50, e)
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = b""
        try:
            err_body = exc.read() or b""
        except Exception:
            pass
        logger.warning(
            "cloudflare_access_user_verify_http_error",
            extra={
                "code": exc.code,
                "body_prefix": (err_body[:300] or b"").decode("utf-8", "replace"),
            },
        )
        return {
            "ok": False,
            "count": 0,
            "user_ids": [],
            "emails_matched": [],
            "error": f"http_{exc.code}",
        }
    except (urllib.error.URLError, ValueError) as ex:
        logger.warning("cloudflare_access_user_verify_failed", extra={"reason": str(ex)[:200]})
        return {
            "ok": False,
            "count": 0,
            "user_ids": [],
            "emails_matched": [],
            "error": "network_or_json",
        }
    if not isinstance(payload, dict) or not payload.get("success"):
        return {
            "ok": False,
            "count": 0,
            "user_ids": [],
            "emails_matched": [],
            "error": "not_success",
        }
    result = payload.get("result")
    if not isinstance(result, list):
        return {
            "ok": True,
            "count": 0,
            "user_ids": [],
            "emails_matched": [],
            "error": None,
        }
    uids: list[str] = []
    emails_matched: list[str] = []
    for row in result:
        if not isinstance(row, dict):
            continue
        uid = str(row.get("id") or row.get("uid") or "").strip()
        if uid:
            uids.append(uid)
        em = access_user_email_from_row(row)
        if em:
            emails_matched.append(em)
    return {
        "ok": True,
        "count": len(result),
        "user_ids": uids[:5],
        "emails_matched": emails_matched[:5],
        "error": None,
    }


def _v4_error_is_access_user_already_exists(payload: dict) -> bool:
    """Cloudflare returns e.g. access.api.error.resource_already_exists on duplicate email."""
    def _text_has_duplicate_marker(s: str) -> bool:
        t = (s or "").lower()
        return (
            "resource_already_exists" in t
            or "access.api.error.resource_already_exists" in t
            or "already exists" in t
            or "already_exist" in t
        )

    errs = payload.get("errors")
    if isinstance(errs, list):
        for e in errs:
            if not isinstance(e, dict):
                continue
            msg = (e.get("message") or "") if e.get("message") is not None else ""
            code = (e.get("code") or "") if e.get("code") is not None else ""
            s = f"{code} {msg}"
            if _text_has_duplicate_marker(s):
                return True
    msgs = payload.get("messages")
    if isinstance(msgs, list):
        for m in msgs:
            if not isinstance(m, dict):
                continue
            text = str(m.get("message") or "")
            if _text_has_duplicate_marker(text):
                return True
    try:
        serialized = json.dumps(payload, ensure_ascii=True)
    except Exception:
        serialized = str(payload)
    if _text_has_duplicate_marker(serialized):
        return True
    return False


def fetch_cloudflare_access_user_rows_by_email(logger: logging.Logger, *, email: str) -> list[dict]:
    """GET /access/users?email=… page 1. [] on any failure; never abort."""
    account_id = CF_ACCESS_ACCOUNT_ID
    token = CF_ACCESS_API_TOKEN
    e = (email or "").strip().lower()
    if not account_id or not token or "@" not in e:
        return []
    base = CF_ACCESS_USERS_URL or f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/users"
    url = _access_users_list_url(base, 1, 100, e)
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as ex:  # noqa: BLE001 — best-effort helper
        logger.debug("cloudflare_access_user_list_by_email_failed", extra={"reason": str(ex)[:200]})
        return []
    if not isinstance(payload, dict) or not payload.get("success"):
        return []
    result = payload.get("result")
    if not isinstance(result, list):
        return []
    return [r for r in result if isinstance(r, dict)]


def _message_from_v4_error_payload(payload: dict) -> str:
    errs = payload.get("errors")
    if isinstance(errs, list) and errs:
        e0 = errs[0] if isinstance(errs[0], dict) else {}
        msg = e0.get("message")
        if isinstance(msg, str) and msg.strip():
            return msg.strip()
    msgs = payload.get("messages")
    if isinstance(msgs, list) and msgs:
        m0 = msgs[0] if isinstance(msgs[0], dict) else {}
        t = m0.get("message")
        if isinstance(t, str) and t.strip():
            return t.strip()
    return "cloudflare_api_error"


def create_cloudflare_access_user(
    logger: logging.Logger, *, email: str, name: str | None
) -> tuple[dict, bool]:
    """POST /accounts/{account_id}/access/users — provision a user in Zero Trust Access.

    Returns (user_object, is_idempotent) where is_idempotent is True when the user already
    existed (resource_already_exists) and we resolved the row by GET.
    """
    account_id = CF_ACCESS_ACCOUNT_ID
    token = CF_ACCESS_API_TOKEN
    if not account_id or not token:
        abort(400, description="Cloudflare Access sync is not configured")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/users"
    body: dict[str, object] = {"email": (email or "").strip().lower()}
    if name and str(name).strip():
        body["name"] = str(name).strip()
    req = urllib.request.Request(
        url,
        method="POST",
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as exc:
        err_body = b""
        try:
            err_body = exc.read() or b""
        except Exception:
            pass
        logger.warning(
            "cloudflare_access_user_create_http_error",
            extra={"code": exc.code, "body_prefix": (err_body[:400] or b"").decode("utf-8", "replace")},
        )
        ep: dict | None = None
        try:
            if err_body:
                p = json.loads(err_body.decode("utf-8"))
                ep = p if isinstance(p, dict) else None
        except ValueError:
            ep = None
        duplicate_like = (
            (ep is not None and _v4_error_is_access_user_already_exists(ep))
            or (int(exc.code or 0) in (400, 409) and "@" in (email or ""))
        )
        if duplicate_like:
            rows = fetch_cloudflare_access_user_rows_by_email(logger, email=email)
            if rows:
                row0 = rows[0]
                u = str(row0.get("id") or row0.get("uid") or "").strip()
                if u:
                    logger.info(
                        "cloudflare_access_user_create_idempotent",
                        extra={"cf_user_id": u, "email": (email or "").strip().lower()[:200]},
                    )
                return (row0, True)
            # Some tenants return duplicate on create, but list/search endpoints stay empty.
            # Treat as idempotent success so the app can continue and update local membership.
            logger.info(
                "cloudflare_access_user_create_idempotent_no_list_row",
                extra={"email": (email or "").strip().lower()[:200], "code": int(exc.code or 0)},
            )
            return ({"email": (email or "").strip().lower(), "name": (name or None)}, True)
        msg = _message_from_v4_error_payload(ep) if ep is not None else f"cloudflare_create_http_{exc.code}"
        if exc.code == 401:
            abort(401, description="Cloudflare API token is invalid or expired (check CF_ACCESS_API_TOKEN).")
        if exc.code == 403:
            abort(
                403,
                description="API token cannot create Access users. Add write permissions for "
                "Access / Zero Trust users to the token, not only read.",
            )
        abort(exc.code if 400 <= exc.code < 600 else 400, description=msg)
    except urllib.error.URLError:
        abort(502, description="cloudflare_access_unreachable")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except ValueError:
        abort(502, description="cloudflare_access_invalid_response")
    if not payload.get("success") and isinstance(payload, dict) and _v4_error_is_access_user_already_exists(payload):
        rows = fetch_cloudflare_access_user_rows_by_email(logger, email=email)
        if rows:
            return (rows[0], True)
        return ({"email": (email or "").strip().lower(), "name": (name or None)}, True)
    if not payload.get("success"):
        m = _message_from_v4_error_payload(payload) if isinstance(payload, dict) else "cloudflare_create_failed"
        abort(502, description=m)
    result = payload.get("result")
    if not isinstance(result, dict):
        abort(502, description="cloudflare_create_invalid_result")
    cf_id = (result.get("id") or result.get("user_id") or result.get("uid") or "")
    if isinstance(cf_id, str) and cf_id.strip():
        logger.info(
            "cloudflare_access_user_create_ok",
            extra={"cf_user_id": cf_id.strip(), "email": (email or "").strip().lower()[:200]},
        )
    return (result, False)


def _cf_account_id_looks_valid_hex(s: str) -> bool:
    t = (s or "").strip()
    if len(t) != 32:
        return False
    return all(c in "0123456789abcdef" for c in t.lower())


def probe_cloudflare_zero_trust_diagnostics(logger: logging.Logger) -> dict:
    """GET /accounts/{id} and GET /access/users (page 1) to compare API reality vs the Zero Trust UI.

    A very common problem is using a **Zone ID** (also 32 hex) as ``CF_ACCESS_ACCOUNT_ID``;
    the Access users API is **account**-scoped, not zone-scoped. The account GET will fail.
    """
    out: dict = {
        "account_id_format_ok": _cf_account_id_looks_valid_hex(CF_ACCESS_ACCOUNT_ID or ""),
        "account_get": None,
        "access_users_list": None,
    }
    account_id = (CF_ACCESS_ACCOUNT_ID or "").strip()
    token = (CF_ACCESS_API_TOKEN or "").strip()
    if not account_id or not token:
        out["skipped"] = "missing_token_or_account_id"
        return out
    if not out["account_id_format_ok"]:
        out["note"] = (
            "CF_ACCESS_ACCOUNT_ID should be 32 hex chars (Account ID in Cloudflare Overview). "
            "If you used a Zone ID, it is also 32 hex but the wrong object — the account GET will fail or list the wrong place."
        )

    def _v4_get(url: str) -> dict | None:
        req = urllib.request.Request(
            url,
            method="GET",
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            err = b""
            try:
                err = exc.read() or b""
            except Exception:
                pass
            try:
                body = json.loads(err.decode("utf-8")) if err else {}
            except ValueError:
                body = {}
            msg = ""
            if isinstance(body, dict):
                msg = _message_from_v4_error_payload(body)
            logger.warning(
                "cf_probe_http_error", extra={"url": url[:120], "code": exc.code, "msg": (msg or "")[:200]}
            )
            return {"_probe_http_code": exc.code, "_probe_errors": body}
        except (urllib.error.URLError, ValueError, OSError) as ex:
            logger.warning("cf_probe_url_error", extra={"url": url[:100], "reason": str(ex)[:200]})
            return None

    acc_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}"
    ap = _v4_get(acc_url)
    if ap is None:
        out["account_get"] = {"ok": False, "error": "unreachable_or_invalid_json"}
    elif isinstance(ap, dict) and ap.get("_probe_http_code") is not None:
        c = int(ap.get("_probe_http_code") or 0)
        out["account_get"] = {
            "ok": False,
            "http_status": c,
            "message": (ap.get("_probe_errors") or {}),
        }
    elif isinstance(ap, dict) and ap is not None and not ap.get("success"):
        out["account_get"] = {
            "ok": False,
            "error": "api_success_false",
            "cf_errors": ap.get("errors"),
        }
    elif isinstance(ap, dict) and ap.get("success") and isinstance(ap.get("result"), dict):
        r = ap.get("result") or {}
        name = (r.get("name") or "") if isinstance(r.get("name"), str) else None
        out["account_get"] = {
            "ok": True,
            "account_name_abbrev": (name or "")[:48] or None,
            "id_suffix_6": (account_id[-6:] if len(account_id) >= 6 else None),
        }
    else:
        out["account_get"] = {"ok": False, "error": "unexpected_shape", "raw_success": ap.get("success") if isinstance(ap, dict) else None}

    base = CF_ACCESS_USERS_URL or f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/users"
    list_url = _access_users_list_url(base, 1, 100, None)
    lp = _v4_get(list_url)
    if lp is None:
        out["access_users_list"] = {"ok": False, "error": "unreachable"}
    elif isinstance(lp, dict) and lp.get("_probe_http_code") is not None:
        out["access_users_list"] = {
            "ok": False,
            "http_status": int(lp.get("_probe_http_code") or 0),
        }
    elif isinstance(lp, dict) and not lp.get("success"):
        out["access_users_list"] = {"ok": False, "error": "api_success_false", "cf_errors": lp.get("errors")}
    elif isinstance(lp, dict) and lp.get("success") and isinstance(lp.get("result"), list):
        rinfo = lp.get("result_info") or {}
        total = rinfo.get("total_count")
        nfirst = len(lp.get("result") or [])
        try:
            total_i = int(total) if total is not None else nfirst
        except (TypeError, ValueError):
            total_i = nfirst
        out["access_users_list"] = {
            "ok": True,
            "result_info_total_count": total_i,
            "first_page_rows": nfirst,
            "message_if_empty": None
            if total_i
            else (
                "The Public API reports zero Access directory users in this **account**."
                " If the Studio created users, CF_ACCESS_ACCOUNT_ID in the server likely does not match the account"
                " you open in the Zero Trust (one.dash) web UI — or you are in another Cloudflare org in the browser."
            ),
        }
    else:
        out["access_users_list"] = {"ok": False, "error": "not_success", "raw": bool(lp)}

    return out


def ensure_cloudflare_access_policy_allows_email(
    logger: logging.Logger, *, email: str
) -> dict:
    """Best-effort: ensure managed Access policy includes this email.

    Requires:
    - CF_ACCESS_ACCOUNT_ID + CF_ACCESS_API_TOKEN
    - CF_ACCESS_STUDIO_DOMAIN (app domain lookup)
    """
    account_id = (CF_ACCESS_ACCOUNT_ID or "").strip()
    token = (CF_ACCESS_API_TOKEN or "").strip()
    studio_domain = (CF_ACCESS_STUDIO_DOMAIN or "").strip().lower()
    policy_name = (CF_ACCESS_MANAGED_POLICY_NAME or "studio-members-managed").strip()
    e = (email or "").strip().lower()
    if not account_id or not token or not studio_domain or "@" not in e:
        return {"ok": False, "status": "skipped_not_configured"}

    def _req_json(url: str, method: str = "GET", body: dict | None = None) -> tuple[int, dict | None]:
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            method=method,
            data=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return int(resp.status), json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body_b = b""
            try:
                body_b = exc.read() or b""
            except Exception:
                pass
            try:
                parsed = json.loads(body_b.decode("utf-8")) if body_b else {}
            except ValueError:
                parsed = {}
            return int(exc.code or 0), parsed if isinstance(parsed, dict) else {}
        except (urllib.error.URLError, ValueError):
            return 0, None

    apps_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/apps"
    st, apps_payload = _req_json(apps_url, "GET")
    if st != 200 or not isinstance(apps_payload, dict) or not apps_payload.get("success"):
        logger.warning("cf_policy_sync_apps_list_failed", extra={"status": st})
        return {"ok": False, "status": f"apps_list_failed_{st or 'net'}"}
    apps = apps_payload.get("result") or []
    app = None
    if isinstance(apps, list):
        for row in apps:
            if isinstance(row, dict) and str(row.get("domain") or "").strip().lower() == studio_domain:
                app = row
                break
    app_id = str((app or {}).get("id") or "").strip()
    if not app_id:
        return {"ok": False, "status": "app_not_found", "domain": studio_domain}

    policies_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/apps/{app_id}/policies"
    stp, pol_payload = _req_json(policies_url, "GET")
    if stp != 200 or not isinstance(pol_payload, dict) or not pol_payload.get("success"):
        logger.warning("cf_policy_sync_policies_list_failed", extra={"status": stp, "app_id": app_id})
        return {"ok": False, "status": f"policies_list_failed_{stp or 'net'}", "app_id": app_id}
    policies = pol_payload.get("result") or []
    target = None
    if isinstance(policies, list):
        for p in policies:
            if isinstance(p, dict) and str(p.get("name") or "").strip() == policy_name:
                target = p
                break

    include: list[dict] = []
    if isinstance(target, dict):
        raw = target.get("include")
        if isinstance(raw, list):
            include = [x for x in raw if isinstance(x, dict)]
    current_emails = set()
    for inc in include:
        em_obj = inc.get("email")
        if isinstance(em_obj, dict):
            em = str(em_obj.get("email") or "").strip().lower()
            if em:
                current_emails.add(em)
    if e in current_emails and isinstance(target, dict) and str(target.get("id") or "").strip():
        return {"ok": True, "status": "already_present", "policy_id": str(target.get("id"))}

    include.append({"email": {"email": e}})
    # keep deterministic order by email
    dedup = {}
    for inc in include:
        em_obj = inc.get("email") if isinstance(inc, dict) else None
        em = str((em_obj or {}).get("email") or "").strip().lower()
        if em:
            dedup[em] = {"email": {"email": em}}
    include_final = [dedup[k] for k in sorted(dedup.keys())]

    body = {
        "name": policy_name,
        "decision": "allow",
        "precedence": int((target or {}).get("precedence") or 2),
        "include": include_final,
        "exclude": [],
        "require": [],
    }
    if isinstance(target, dict) and str(target.get("id") or "").strip():
        pid = str(target.get("id"))
        stw, wr = _req_json(f"{policies_url}/{pid}", "PUT", body)
        if stw == 200 and isinstance(wr, dict) and wr.get("success"):
            return {"ok": True, "status": "updated", "policy_id": pid}
        logger.warning("cf_policy_sync_update_failed", extra={"status": stw, "policy_id": pid})
        return {"ok": False, "status": f"update_failed_{stw or 'net'}", "policy_id": pid}
    stc, cr = _req_json(policies_url, "POST", body)
    if stc in (200, 201) and isinstance(cr, dict) and cr.get("success"):
        pid = str(((cr.get("result") or {}).get("id") if isinstance(cr.get("result"), dict) else "") or "")
        return {"ok": True, "status": "created", "policy_id": pid or None}
    logger.warning("cf_policy_sync_create_failed", extra={"status": stc, "app_id": app_id})
    return {"ok": False, "status": f"create_failed_{stc or 'net'}", "app_id": app_id}


def remove_email_from_cloudflare_access_policy(
    logger: logging.Logger, *, email: str
) -> dict:
    """Best-effort: remove email from managed Access policy include list."""
    if CF_ACCESS_POLICY_APPEND_ONLY:
        return {"ok": True, "status": "skipped_append_only_guard"}
    account_id = (CF_ACCESS_ACCOUNT_ID or "").strip()
    token = (CF_ACCESS_API_TOKEN or "").strip()
    studio_domain = (CF_ACCESS_STUDIO_DOMAIN or "").strip().lower()
    policy_name = (CF_ACCESS_MANAGED_POLICY_NAME or "studio-members-managed").strip()
    e = (email or "").strip().lower()
    if not account_id or not token or not studio_domain or "@" not in e:
        return {"ok": False, "status": "skipped_not_configured"}

    def _req_json(url: str, method: str = "GET", body: dict | None = None) -> tuple[int, dict | None]:
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(
            url,
            method=method,
            data=payload,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                return int(resp.status), json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body_b = b""
            try:
                body_b = exc.read() or b""
            except Exception:
                pass
            try:
                parsed = json.loads(body_b.decode("utf-8")) if body_b else {}
            except ValueError:
                parsed = {}
            return int(exc.code or 0), parsed if isinstance(parsed, dict) else {}
        except (urllib.error.URLError, ValueError):
            return 0, None

    apps_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/apps"
    st, apps_payload = _req_json(apps_url, "GET")
    if st != 200 or not isinstance(apps_payload, dict) or not apps_payload.get("success"):
        logger.warning("cf_policy_sync_apps_list_failed", extra={"status": st})
        return {"ok": False, "status": f"apps_list_failed_{st or 'net'}"}
    apps = apps_payload.get("result") or []
    app = None
    if isinstance(apps, list):
        for row in apps:
            if isinstance(row, dict) and str(row.get("domain") or "").strip().lower() == studio_domain:
                app = row
                break
    app_id = str((app or {}).get("id") or "").strip()
    if not app_id:
        return {"ok": False, "status": "app_not_found", "domain": studio_domain}

    policies_url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/access/apps/{app_id}/policies"
    stp, pol_payload = _req_json(policies_url, "GET")
    if stp != 200 or not isinstance(pol_payload, dict) or not pol_payload.get("success"):
        logger.warning("cf_policy_sync_policies_list_failed", extra={"status": stp, "app_id": app_id})
        return {"ok": False, "status": f"policies_list_failed_{stp or 'net'}", "app_id": app_id}
    policies = pol_payload.get("result") or []
    target = None
    if isinstance(policies, list):
        for p in policies:
            if isinstance(p, dict) and str(p.get("name") or "").strip() == policy_name:
                target = p
                break
    if not isinstance(target, dict) or not str(target.get("id") or "").strip():
        return {"ok": True, "status": "policy_missing_nothing_to_remove"}

    include: list[dict] = []
    raw = target.get("include")
    if isinstance(raw, list):
        include = [x for x in raw if isinstance(x, dict)]
    dedup = {}
    for inc in include:
        em_obj = inc.get("email") if isinstance(inc, dict) else None
        em = str((em_obj or {}).get("email") or "").strip().lower()
        if em and em != e:
            dedup[em] = {"email": {"email": em}}
    include_final = [dedup[k] for k in sorted(dedup.keys())]

    body = {
        "name": policy_name,
        "decision": "allow",
        "precedence": int((target or {}).get("precedence") or 2),
        "include": include_final,
        "exclude": [],
        "require": [],
    }
    pid = str(target.get("id") or "").strip()
    stw, wr = _req_json(f"{policies_url}/{pid}", "PUT", body)
    if stw == 200 and isinstance(wr, dict) and wr.get("success"):
        return {"ok": True, "status": "removed", "policy_id": pid}
    logger.warning("cf_policy_sync_remove_failed", extra={"status": stw, "policy_id": pid})
    return {"ok": False, "status": f"remove_failed_{stw or 'net'}", "policy_id": pid}