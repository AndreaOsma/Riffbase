"""Flask CLI commands for self-hosted admin tasks that don't need email/SMTP.

Run inside the container: `docker exec -it <container> flask reset-password
you@example.com newpassword123` (or `docker compose exec riffbase ...`).
Flask's CLI auto-discovers app.py in the working directory, no FLASK_APP
setup needed.
"""
from __future__ import annotations

import click
from flask import Flask
from werkzeug.security import generate_password_hash

from modules.db import db, now_iso


def register_cli(app: Flask) -> None:
    @app.cli.command("reset-password")
    @click.argument("email")
    @click.argument("new_password")
    def reset_password(email: str, new_password: str) -> None:
        """Reset a member's password directly — for when you're locked out and
        don't have email configured to use the web "forgot password" flow."""
        email_norm = email.strip().lower()
        if len(new_password) < 8:
            click.echo("Password must be at least 8 characters.", err=True)
            raise SystemExit(1)
        password_hash = generate_password_hash(new_password)
        with db() as conn:
            row = conn.execute(
                "SELECT id FROM band_members WHERE email = ?", (email_norm,)
            ).fetchone()
            if row is None:
                click.echo(f"No member found with email {email_norm}.", err=True)
                raise SystemExit(1)
            member_id = int(row["id"])
            conn.execute(
                "UPDATE band_members SET password_hash = ?, active = 1, updated_at = ? WHERE id = ?",
                (password_hash, now_iso(), member_id),
            )
            # Same as the email-based reset flow: a leaked-then-reset password
            # shouldn't leave old sessions (e.g. someone else's device) valid.
            conn.execute("DELETE FROM auth_sessions WHERE member_id = ?", (member_id,))
        click.echo(f"Password updated for {email_norm}. Existing sessions were signed out.")

    @app.cli.command("list-members")
    def list_members() -> None:
        """List accounts — to find the right email before reset-password."""
        with db() as conn:
            rows = conn.execute(
                "SELECT email, role, active FROM band_members ORDER BY id"
            ).fetchall()
        if not rows:
            click.echo("No members yet — the app is still at the setup screen.")
            return
        for r in rows:
            status = "active" if int(r["active"] or 0) == 1 else "inactive"
            click.echo(f"{r['email']}\t{r['role']}\t{status}")
