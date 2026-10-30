"""Fleet provisioning API for per-band instances."""
from __future__ import annotations

import logging
import os
import subprocess
from pathlib import Path

from flask import Flask, abort, jsonify, request
from flask_limiter import Limiter

from modules.auth import validate_band_key
from modules.constants import APP_RUNTIME, FLEET_PROVISION_TOKEN, SAAS_CONTROL_PLANE
from modules.db import db, now_iso
from modules.organizations import add_organization_band, update_band_status
from modules.validation import required_text_guarded


def _require_fleet_token() -> None:
    token = (request.headers.get("Authorization") or "").replace("Bearer", "").strip()
    if not FLEET_PROVISION_TOKEN or token != FLEET_PROVISION_TOKEN:
        abort(403, description="invalid fleet provision token")


def register_fleet_routes(app: Flask, limiter: Limiter, logger: logging.Logger) -> None:
    if not (APP_RUNTIME == "saas" and SAAS_CONTROL_PLANE):
        return

    @app.route("/api/fleet/provision", methods=["POST"])
    @limiter.limit("20 per hour")
    def api_fleet_provision():
        _require_fleet_token()
        data = request.get_json(silent=True) or {}
        org_id = int(data.get("org_id") or 0)
        band_key = validate_band_key(data.get("band_key"))
        band_name = required_text_guarded(data, "band_name", 140)
        public_host = required_text_guarded(data, "public_host", 220)
        seat_limit = int(data.get("seat_limit") or 0)  # 0 = unlimited
        instance_url = f"https://{public_host}".rstrip("/")

        script = Path(__file__).resolve().parents[2] / "deploy" / "scripts" / "provision-band.sh"
        if script.is_file():
            env = os.environ.copy()
            env.update(
                {
                    "BAND_KEY": band_key,
                    "BAND_NAME": band_name,
                    "PUBLIC_HOST": public_host,
                    "SAAS_SEAT_LIMIT": str(seat_limit),
                }
            )
            try:
                subprocess.run(
                    ["bash", str(script), "--dry-run"],
                    check=True,
                    capture_output=True,
                    text=True,
                    env=env,
                    timeout=120,
                )
            except subprocess.CalledProcessError as exc:
                logger.warning("fleet_provision_script_failed: %s", exc.stderr[:500])
                abort(500, description="fleet provision script failed")

        with db() as conn:
            band = add_organization_band(
                conn,
                org_id=org_id,
                band_key=band_key,
                band_name=band_name,
                instance_url=instance_url,
                seat_limit=seat_limit,
            )
            update_band_status(conn, int(band["id"]), "active")
        return jsonify({"ok": True, "band": band, "provisioned_at": now_iso()}), 201

    @app.route("/api/fleet/bands/<band_key>", methods=["GET"])
    @limiter.limit("60 per minute")
    def api_fleet_band_status(band_key: str):
        _require_fleet_token()
        key = validate_band_key(band_key)
        with db() as conn:
            row = conn.execute(
                "SELECT * FROM organization_bands WHERE band_key = ? ORDER BY id DESC LIMIT 1",
                (key,),
            ).fetchone()
            if not row:
                abort(404)
            return jsonify(dict(row))
