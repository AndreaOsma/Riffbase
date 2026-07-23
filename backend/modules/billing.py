"""Stripe billing for SaaS control-plane organizations."""
from __future__ import annotations

import json
import logging
import sqlite3
from typing import Any

from flask import abort

from modules.constants import (
    BILLING_ENABLED,
    SAAS_CONTROL_PLANE,
    STRIPE_PRICE_ANNUAL,
    STRIPE_PRICE_MONTHLY,
    STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET,
)
from modules.db import now_iso, set_setting

logger = logging.getLogger("riffbase-api")

try:
    import stripe
except ImportError:  # pragma: no cover
    stripe = None  # type: ignore[assignment]

PLAN_LIMITS: dict[str, dict[str, int]] = {
    "community": {"bands": 1, "seats_per_band": 5},
    "band_pro": {"bands": 1, "seats_per_band": 15},
    "organization": {"bands": 25, "seats_per_band": 25},
}


def billing_configured() -> bool:
    return bool(BILLING_ENABLED and SAAS_CONTROL_PLANE and STRIPE_SECRET_KEY and stripe)


def _stripe_client():
    if not billing_configured():
        abort(503, description="billing is not configured")
    stripe.api_key = STRIPE_SECRET_KEY
    return stripe


def get_or_create_stripe_customer(conn: sqlite3.Connection, *, org_id: int, email: str, name: str) -> str:
    row = conn.execute("SELECT stripe_customer_id FROM organizations WHERE id = ?", (org_id,)).fetchone()
    if row and row["stripe_customer_id"]:
        return str(row["stripe_customer_id"])
    customer = _stripe_client().Customer.create(email=email, name=name, metadata={"org_id": str(org_id)})
    conn.execute(
        "UPDATE organizations SET stripe_customer_id = ?, updated_at = ? WHERE id = ?",
        (customer.id, now_iso(), org_id),
    )
    return str(customer.id)


def create_checkout_session(
    conn: sqlite3.Connection,
    *,
    org_id: int,
    email: str,
    org_name: str,
    plan: str,
    success_url: str,
    cancel_url: str,
) -> dict[str, str]:
    price_id = STRIPE_PRICE_MONTHLY if plan == "monthly" else STRIPE_PRICE_ANNUAL
    if not price_id:
        abort(503, description="stripe price not configured")
    customer_id = get_or_create_stripe_customer(conn, org_id=org_id, email=email, name=org_name)
    session = _stripe_client().checkout.Session.create(
        mode="subscription",
        customer=customer_id,
        line_items=[{"price": price_id, "quantity": 1}],
        success_url=success_url,
        cancel_url=cancel_url,
        metadata={"org_id": str(org_id), "plan_tier": "organization"},
        subscription_data={"metadata": {"org_id": str(org_id), "plan_tier": "organization"}},
    )
    return {"checkout_url": str(session.url), "session_id": str(session.id)}


def create_customer_portal_session(conn: sqlite3.Connection, *, org_id: int, return_url: str) -> dict[str, str]:
    row = conn.execute("SELECT stripe_customer_id FROM organizations WHERE id = ?", (org_id,)).fetchone()
    if not row or not row["stripe_customer_id"]:
        abort(400, description="no stripe customer for organization")
    session = _stripe_client().billing_portal.Session.create(
        customer=str(row["stripe_customer_id"]),
        return_url=return_url,
    )
    return {"portal_url": str(session.url)}


def apply_subscription_to_org(conn: sqlite3.Connection, *, org_id: int, subscription: dict[str, Any]) -> None:
    status = str(subscription.get("status") or "")
    plan_tier = "organization"
    meta = subscription.get("metadata") or {}
    if isinstance(meta, dict) and meta.get("plan_tier"):
        plan_tier = str(meta["plan_tier"])
    limits = PLAN_LIMITS.get(plan_tier, PLAN_LIMITS["organization"])
    active = 1 if status in {"active", "trialing"} else 0
    conn.execute(
        """
        UPDATE organizations
        SET plan_tier = ?, stripe_subscription_id = ?, subscription_status = ?,
            band_limit = ?, seat_limit_per_band = ?, active = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            plan_tier,
            str(subscription.get("id") or ""),
            status,
            limits["bands"],
            limits["seats_per_band"],
            active,
            now_iso(),
            org_id,
        ),
    )


def record_webhook_event(conn: sqlite3.Connection, event_id: str, payload: dict[str, Any]) -> bool:
    try:
        conn.execute(
            "INSERT INTO stripe_webhook_events (event_id, payload_json, created_at) VALUES (?, ?, ?)",
            (event_id, json.dumps(payload, ensure_ascii=True), now_iso()),
        )
        return True
    except sqlite3.IntegrityError:
        return False


def handle_stripe_webhook(payload: bytes, sig_header: str | None, conn: sqlite3.Connection) -> dict[str, str]:
    if not STRIPE_WEBHOOK_SECRET or not stripe:
        abort(503, description="stripe webhook not configured")
    stripe.api_key = STRIPE_SECRET_KEY
    try:
        event = stripe.Webhook.construct_event(payload, sig_header or "", STRIPE_WEBHOOK_SECRET)
    except Exception as exc:
        logger.warning("stripe_webhook_invalid: %s", exc)
        abort(400, description="invalid stripe webhook")
    event_id = str(event.get("id") or "")
    if not event_id:
        abort(400, description="missing event id")
    if not record_webhook_event(conn, event_id, dict(event)):
        return {"status": "duplicate"}
    etype = str(event.get("type") or "")
    data_obj = (event.get("data") or {}).get("object") or {}
    if etype in {"customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"}:
        meta = data_obj.get("metadata") or {}
        org_id = int(meta.get("org_id") or 0)
        if not org_id:
            cust_id = str(data_obj.get("customer") or "")
            row = conn.execute("SELECT id FROM organizations WHERE stripe_customer_id = ?", (cust_id,)).fetchone()
            org_id = int(row["id"]) if row else 0
        if org_id:
            apply_subscription_to_org(conn, org_id=org_id, subscription=dict(data_obj))
    elif etype == "checkout.session.completed":
        meta = data_obj.get("metadata") or {}
        org_id = int(meta.get("org_id") or 0)
        sub_id = str(data_obj.get("subscription") or "")
        if org_id and sub_id:
            sub = _stripe_client().Subscription.retrieve(sub_id)
            apply_subscription_to_org(conn, org_id=org_id, subscription=dict(sub))
    set_setting(conn, "billing.last_webhook_at", now_iso())
    return {"status": "ok"}


def read_billing_status(conn: sqlite3.Connection, org_id: int) -> dict[str, object]:
    row = conn.execute(
        """
        SELECT plan_tier, subscription_status, stripe_customer_id, stripe_subscription_id,
               band_limit, seat_limit_per_band, active
        FROM organizations WHERE id = ?
        """,
        (org_id,),
    ).fetchone()
    if not row:
        abort(404)
    return {
        "billing_enabled": billing_configured(),
        "plan_tier": row["plan_tier"],
        "subscription_status": row["subscription_status"],
        "has_customer": bool(row["stripe_customer_id"]),
        "has_subscription": bool(row["stripe_subscription_id"]),
        "band_limit": int(row["band_limit"] or 1),
        "seat_limit_per_band": int(row["seat_limit_per_band"] or 5),
        "active": bool(int(row["active"] or 0)),
        "prices_configured": bool(STRIPE_PRICE_MONTHLY and STRIPE_PRICE_ANNUAL),
    }
