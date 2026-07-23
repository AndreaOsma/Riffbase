"""Stripe billing API routes (control plane)."""
from __future__ import annotations

import logging

from flask import Flask, abort, jsonify, request
from flask_limiter import Limiter

from modules.auth import get_current_member
from modules.billing import (
    billing_configured,
    create_checkout_session,
    create_customer_portal_session,
    handle_stripe_webhook,
    read_billing_status,
)
from modules.constants import BILLING_ENABLED, SAAS_CONTROL_PLANE
from modules.db import db
from modules.organizations import get_org_member, require_org_role


def register_billing_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:
    if not (BILLING_ENABLED and SAAS_CONTROL_PLANE):
        return

    @app.route("/api/billing/status", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_billing_status():
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            org_row = get_org_member(conn, str(member["email"]))
            if not org_row:
                abort(403, description="organization membership required")
            return jsonify(read_billing_status(conn, int(org_row["org_id"])))

    @app.route("/api/billing/checkout", methods=["POST"])
    @limiter.limit("20 per minute")
    def api_billing_checkout():
        if not billing_configured():
            abort(503, description="billing not configured")
        member = get_current_member()
        if not member:
            abort(401)
        data = request.get_json(silent=True) or {}
        plan = str(data.get("plan") or "monthly").strip().lower()
        if plan not in {"monthly", "annual"}:
            abort(400, description="plan must be monthly or annual")
        with db() as conn:
            org_row = require_org_role(conn, str(member["email"]), {"org_owner", "org_admin"})
            org_id = int(org_row["org_id"])
            base = request.host_url.rstrip("/")
            session = create_checkout_session(
                conn,
                org_id=org_id,
                email=str(member["email"]),
                org_name=str(org_row["org_name"] or "Organization"),
                plan=plan,
                success_url=f"{base}/?view=organization&billing=success",
                cancel_url=f"{base}/?view=organization&billing=cancel",
            )
        return jsonify(session)

    @app.route("/api/billing/portal", methods=["POST"])
    @limiter.limit("20 per minute")
    def api_billing_portal():
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            org_row = require_org_role(conn, str(member["email"]), {"org_owner", "org_admin"})
            portal = create_customer_portal_session(
                conn,
                org_id=int(org_row["org_id"]),
                return_url=f"{request.host_url.rstrip('/')}/?view=organization",
            )
        return jsonify(portal)

    @app.route("/api/billing/webhook", methods=["POST"])
    @limiter.exempt
    def api_billing_webhook():
        sig = request.headers.get("Stripe-Signature")
        with db() as conn:
            result = handle_stripe_webhook(request.get_data(), sig, conn)
        return jsonify(result)
