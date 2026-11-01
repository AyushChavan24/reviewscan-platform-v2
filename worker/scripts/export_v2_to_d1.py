"""Export ReviewScan V2 (FastAPI / PostgreSQL or SQLite) data to a SQL file for Cloudflare D1.

Usage (from the repository root, with the V2 virtualenv):
    python worker/scripts/export_v2_to_d1.py --source-url postgresql://user:pass@host/db --out v2-export.sql
    python worker/scripts/export_v2_to_d1.py --source-url sqlite:///reviewscan_dev.db --out v2-export.sql --include-feedback

Then load it into an EMPTY, migrated D1 database:
    cd worker
    npx wrangler d1 migrations apply DB --remote
    npx wrangler d1 execute DB --remote --file=../v2-export.sql

What is exported: businesses, review suggestions, optionally private feedback (--include-feedback) and audit logs.
What is NOT exported: user accounts and sessions. V2 stores Argon2 hashes, which the Worker cannot verify;
create the administrator with /setup and re-grant owner access in the admin UI.
Nothing is written to any database by this script; it only reads the source and writes a file.
"""
from __future__ import annotations

import argparse
import sys
from datetime import datetime

from sqlalchemy import create_engine, text


def normalize(url: str) -> str:
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://"):]
    return url


def lit(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, (int, float)):
        return str(int(value)) if float(value).is_integer() else str(value)
    if isinstance(value, datetime):
        value = value.replace(tzinfo=None).strftime("%Y-%m-%d %H:%M:%S")
    s = str(value)
    if len(s) > 19 and s[4] == "-" and s[10] in "T ":  # ISO timestamp text
        s = s[:19].replace("T", " ")
    return "'" + s.replace("'", "''") + "'"


def rows(conn, sql: str):
    return [dict(r) for r in conn.execute(text(sql)).mappings()]


def main(argv=None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source-url", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--include-feedback", action="store_true", help="also export private customer feedback")
    p.add_argument("--include-audit", action="store_true", help="also export the audit log")
    a = p.parse_args(argv)

    engine = create_engine(normalize(a.source_url))
    out: list[str] = [
        "-- ReviewScan V2 -> D1 export generated " + datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S") + " UTC",
        "-- Load into an EMPTY, migrated D1 database. Contains no user accounts or passwords.",
    ]
    with engine.connect() as conn:
        businesses = rows(conn, "SELECT * FROM businesses ORDER BY id")
        for b in businesses:
            cols = ["id", "slug", "name", "industry", "location", "website", "google_review_url", "owner_email", "logo_url",
                    "accent", "welcome_message", "active", "created_at", "updated_at"]
            vals = [b.get("id"), b["slug"], b["name"], b.get("industry") or "general", b.get("location") or "", b.get("website") or "",
                    b.get("google_review_url") or "", b.get("owner_email") or "", b.get("logo_url") or "", (b.get("accent") or "#5036F5").upper(),
                    b.get("welcome_message") or "", bool(b.get("active", True)), b.get("created_at"), b.get("updated_at") or b.get("created_at")]
            out.append(f"INSERT INTO businesses ({', '.join(cols)}) VALUES ({', '.join(lit(v) for v in vals)});")
        sugg = rows(conn, "SELECT * FROM review_suggestions ORDER BY business_id, position, id")
        for s in sugg:
            out.append("INSERT INTO review_suggestions (business_id, title, category, text, position, created_at) VALUES ("
                       + ", ".join(lit(v) for v in (s["business_id"], s["title"], s.get("category") or "General", s["text"], s.get("position") or 0, s.get("created_at"))) + ");")
        fb = []
        if a.include_feedback:
            fb = rows(conn, "SELECT * FROM feedback ORDER BY id")
            for f in fb:
                status = f.get("email_status") if f.get("email_status") in ("pending", "sent", "failed") else "pending"
                vals = (f["business_id"], f["rating"], f["message"], f.get("name") or "", f.get("email") or "", f.get("ip_hash") or "imported",
                        f.get("read_at"), status, f.get("email_attempts") or 0, f.get("email_error") or "", bool(f.get("email_error_permanent")),
                        f.get("email_sent_at"), f.get("created_at"))
                out.append("INSERT INTO feedback (business_id, rating, message, name, email, ip_hash, read_at, email_status, email_attempts, "
                           "email_error, email_error_permanent, email_sent_at, created_at) VALUES (" + ", ".join(lit(v) for v in vals) + ");")
        audit = []
        if a.include_audit:
            audit = rows(conn, "SELECT * FROM audit_logs ORDER BY id")
            for e in audit:
                vals = (e.get("actor_email") or "", e["action"], e.get("target_type") or "", e.get("target_id"), e.get("detail") or "", e.get("created_at"))
                out.append("INSERT INTO audit_logs (actor_email, action, target_type, target_id, detail, created_at) VALUES (" + ", ".join(lit(v) for v in vals) + ");")
        out.append(f"INSERT INTO audit_logs (actor_email, action, detail, created_at) VALUES ('system', 'import.v2', {lit(f'{len(businesses)} businesses, {len(fb)} feedback')}, {lit(datetime.utcnow())});")
    with open(a.out, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(out) + "\n")
    print(f"Wrote {a.out}: {len(businesses)} businesses, {len(sugg)} suggestions, {len(fb)} feedback, {len(audit)} audit entries.")
    print("User accounts were not exported. Create the admin at /setup and re-grant owner access.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
