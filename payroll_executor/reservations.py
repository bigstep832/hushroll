"""Local SQLite journal for an approved payroll run. Contains no wallet data."""

import re
import secrets
import sqlite3
from contextlib import closing


class Reservations:
    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("""
                CREATE TABLE IF NOT EXISTS payroll_runs (
                    id TEXT PRIMARY KEY,
                    period TEXT NOT NULL,
                    approval_tag TEXT NOT NULL UNIQUE,
                    opens_at INTEGER NOT NULL,
                    closes_at INTEGER NOT NULL,
                    state TEXT NOT NULL DEFAULT 'armed',
                    txid TEXT
                )
            """)
            db.execute("""
                CREATE UNIQUE INDEX IF NOT EXISTS one_payroll_run_per_period
                ON payroll_runs (period)
                WHERE state NOT IN ('cancelled', 'expired')
            """)

    def arm(self, period, approval_tag, opens_at, closes_at):
        """Called by the local wallet after approval, with an opaque approval tag."""
        if not re.fullmatch(r"[0-9]{4}-(0[1-9]|1[0-2])", period):
            raise ValueError("Period must be YYYY-MM.")
        if not re.fullmatch(r"[0-9a-f]{64}", approval_tag):
            raise ValueError("Invalid approval tag.")
        if type(opens_at) is not int or type(closes_at) is not int or opens_at >= closes_at:
            raise ValueError("Invalid execution window.")
        run_id = secrets.token_hex(16)
        with closing(sqlite3.connect(self.path)) as db, db:
            inserted = db.execute("""
                INSERT INTO payroll_runs (id, period, approval_tag, opens_at, closes_at)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
            """, (run_id, period, approval_tag, opens_at, closes_at)).rowcount
            if not inserted:
                existing = db.execute("""
                    SELECT id, period, opens_at, closes_at FROM payroll_runs
                    WHERE approval_tag = ?
                """, (approval_tag,)).fetchone()
                if existing is not None and existing[1:] == (period, opens_at, closes_at):
                    return existing[0]
                raise ValueError("An existing approval or payroll period conflicts.")
        return run_id

    def claim(self, run_id, approval_tag, now):
        """Consume the attempt before wallet I/O. The caller must own the wallet lock."""
        if type(now) is not int:
            raise ValueError("Execution time must be an integer UTC timestamp.")
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("""
                UPDATE payroll_runs SET state = 'expired'
                WHERE id = ? AND state = 'armed' AND closes_at <= ?
            """, (run_id, now))
            return db.execute("""
                UPDATE payroll_runs SET state = 'executing'
                WHERE id = ? AND approval_tag = ? AND state = 'armed'
                  AND opens_at <= ? AND closes_at > ?
            """, (run_id, approval_tag, now, now)).rowcount == 1

    def cancel(self, run_id):
        return self._transition(run_id, "armed", "cancelled")

    def interrupt(self, run_id):
        """On restart under the wallet lock, stop an unfinished attempt for review."""
        return self._transition(run_id, "executing", "needs_reconciliation")

    def record_submission(self, run_id, txid):
        if not re.fullmatch(r"[0-9a-fA-F]{64}", txid):
            raise ValueError("Invalid transaction ID.")
        return self._transition(run_id, "executing", "submitted", txid.lower())

    def status(self, run_id):
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute("SELECT state FROM payroll_runs WHERE id = ?", (run_id,)).fetchone()
            return row[0] if row else None

    def _transition(self, run_id, before, after, txid=None):
        with closing(sqlite3.connect(self.path)) as db, db:
            return db.execute("""
                UPDATE payroll_runs SET state = ?, txid = ?
                WHERE id = ? AND state = ?
            """, (after, txid, run_id, before)).rowcount == 1
