"""Organization panel API (SaaS control plane)."""
from __future__ import annotations

import logging

from flask import Flask, abort, jsonify, request
from flask_limiter import Limiter

from modules.auth import get_current_member
from modules.constants import SAAS_CONTROL_PLANE, SAAS_PORTAL_ENABLED
from modules.db import db
from modules.organizations import (
    add_organization_band,
    create_organization,
    invite_org_member,
    list_organizations_for_email,
    organization_reporting,
    read_organization,
    require_org_role,
    sync_band_stats,
    update_band_status,
    validate_org_slug,
)
from modules.validation import optional_text_guarded, required_text_guarded


def register_organization_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:
    if not (SAAS_CONTROL_PLANE or SAAS_PORTAL_ENABLED):
        return

    @app.route("/api/org/mine", methods=["GET"])
    @limiter.limit("90 per minute")
    def api_org_mine():
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            return jsonify(list_organizations_for_email(conn, str(member["email"])))

    @app.route("/api/org", methods=["POST"])
    @limiter.limit("10 per hour")
    def api_org_create():
        member = get_current_member()
        if not member:
            abort(401)
        data = request.get_json(silent=True) or {}
        slug = validate_org_slug(data.get("slug"))
        name = required_text_guarded(data, "name", 140)
        with db() as conn:
            org = create_organization(
                conn,
                slug=slug,
                name=name,
                owner_email=str(member["email"]),
                owner_name=optional_text_guarded(data, "owner_name", 180) or str(member["name"] or ""),
            )
        return jsonify(org), 201

    @app.route("/api/org/<int:org_id>", methods=["GET"])
    @limiter.limit("90 per minute")
    def api_org_detail(org_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin", "band_admin"}, org_id)
            return jsonify(read_organization(conn, org_id))

    @app.route("/api/org/<int:org_id>/reporting", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_org_reporting(org_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin", "band_admin"}, org_id)
            return jsonify(organization_reporting(conn, org_id))

    @app.route("/api/org/<int:org_id>/bands", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_org_add_band(org_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        data = request.get_json(silent=True) or {}
        with db() as conn:
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin"}, org_id)
            band = add_organization_band(
                conn,
                org_id=org_id,
                band_key=str(data.get("band_key") or ""),
                band_name=required_text_guarded(data, "band_name", 140),
                instance_url=required_text_guarded(data, "instance_url", 500),
                seat_limit=int(data["seat_limit"]) if data.get("seat_limit") is not None else None,
            )
        return jsonify(band), 201

    @app.route("/api/org/bands/<int:band_id>/status", methods=["PATCH"])
    @limiter.limit("60 per minute")
    def api_org_band_status(band_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        data = request.get_json(silent=True) or {}
        status = str(data.get("status") or "").strip().lower()
        with db() as conn:
            row = conn.execute("SELECT org_id FROM organization_bands WHERE id = ?", (band_id,)).fetchone()
            if not row:
                abort(404)
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin"}, int(row["org_id"]))
            return jsonify(update_band_status(conn, band_id, status))

    @app.route("/api/org/bands/<int:band_id>/sync", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_org_band_sync(band_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        with db() as conn:
            row = conn.execute("SELECT org_id FROM organization_bands WHERE id = ?", (band_id,)).fetchone()
            if not row:
                abort(404)
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin", "band_admin"}, int(row["org_id"]))
            return jsonify(sync_band_stats(conn, band_id))

    @app.route("/api/org/<int:org_id>/members", methods=["POST"])
    @limiter.limit("30 per minute")
    def api_org_invite_member(org_id: int):
        member = get_current_member()
        if not member:
            abort(401)
        data = request.get_json(silent=True) or {}
        with db() as conn:
            require_org_role(conn, str(member["email"]), {"org_owner", "org_admin"}, org_id)
            invited = invite_org_member(
                conn,
                org_id=org_id,
                email=str(data.get("email") or ""),
                name=optional_text_guarded(data, "name", 180),
                role=str(data.get("role") or "band_admin"),
            )
        return jsonify(invited), 201
