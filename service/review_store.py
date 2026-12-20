"""Local storage for Testnet review orders and operator-verified receipts."""

import os
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

FEE_ZATS = 100_000
ORDER_LIFETIME = 30 * 60
POST_GRACE = 60
WEB_ROOT = Path(__file__).resolve().parents[1] / "web"
TESTNET_ADDRESS = re.compile(r"utest1[023456789acdefghjklmnpqrstuvwxyz]{48,500}")

MESSAGES = {
    "awaiting_payment": "Awaiting a confirmed Testnet payment.",
    "payment_confirmed": "Testnet payment verified by the local operator.",
    "expired": "Invoice expired. Contact the operator if you already paid.",
    "generating": "Overpay report is in progress.",
    "needs_reconciliation": "Check the existing Overpay order before taking further action.",
    "failed": "Overpay did not deliver a usable report. Contact the operator.",
    "completed": "Overpay report is ready.",
}


class ReviewError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def unavailable(message="Paid reviews are not configured."):
    return ReviewError(503, "not_configured", message)


def database_path():
    value = os.environ.get("HUSHROLL_DB_PATH")
    if not value or os.environ.get("HUSHROLL_NETWORK", "testnet") != "testnet":
        return None
    if os.environ.get("HUSHROLL_PAYMENT_MODE", "manual") not in ("manual", "wallet_scan"):
        return None
    path = Path(value).expanduser().resolve()
    if path == WEB_ROOT or WEB_ROOT in path.parents or not path.parent.is_dir():
        return None
    if path.exists() and not path.is_file():
        return None
    return path


def address_pool():
    value = os.environ.get("HUSHROLL_SERVICE_ADDRESSES_FILE")
    if not value:
        return ()
    try:
        path = Path(value).expanduser().resolve()
        if path == WEB_ROOT or WEB_ROOT in path.parents:
            return ()
        addresses = tuple(line.strip() for line in path.read_text(encoding="ascii").splitlines() if line.strip())
    except (OSError, UnicodeError):
        return ()
    if len(set(addresses)) != len(addresses) or not all(map(TESTNET_ADDRESS.fullmatch, addresses)):
        return ()
    return addresses


def public_order(order):
    state = order["state"]
    return {
        "id": order["id"],
        "state": state,
        "network": "testnet",
        "expected_zats": order["expected_zats"],
        "payment_mode": os.environ.get("HUSHROLL_PAYMENT_MODE", "manual"),
        "payment_uri": (
            f'zcash:?address={order["service_address"]}&amount=0.00100000'
            if state == "awaiting_payment" else None
        ),
        "checkout_url": None,
        "verification": order["verification"],
        "expires_at": datetime.fromtimestamp(order["expires_at"], timezone.utc).isoformat(),
        "message": ("Incoming Testnet payment verified by the service wallet." if state == "payment_confirmed"
                    and order["verification"] == "wallet_verified" else MESSAGES.get(state, "Payment needs operator reconciliation.")),
        "result_available": state == "completed",
    }


class ReviewStore:
    def __init__(self, path):
        self.path = path

    @contextmanager
    def transaction(self):
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            pass
        else:
            os.close(fd)
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            with db:
                db.execute("""
                    CREATE TABLE IF NOT EXISTS review_orders (
                        id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
                        expires_at INTEGER NOT NULL, state TEXT NOT NULL,
                        expected_zats INTEGER NOT NULL, service_address TEXT NOT NULL UNIQUE,
                        provider_invoice_id TEXT UNIQUE, txid TEXT UNIQUE, verification TEXT,
                        received_zats INTEGER, confirmed_at INTEGER,
                        change_pct INTEGER NOT NULL, over_budget INTEGER NOT NULL,
                        generation_started_at INTEGER, provider_order_id TEXT UNIQUE,
                        result_text TEXT, model TEXT, charged_cents TEXT
                    )
                """)
                db.execute("""
                    CREATE TABLE IF NOT EXISTS review_sessions (
                        browser TEXT NOT NULL, order_id TEXT PRIMARY KEY REFERENCES review_orders(id)
                    )
                """)
                db.execute("CREATE INDEX IF NOT EXISTS review_browser ON review_sessions(browser)")
                db.execute("""
                    CREATE TABLE IF NOT EXISTS review_retries (
                        order_id TEXT NOT NULL REFERENCES review_orders(id),
                        previous_provider_id TEXT PRIMARY KEY,
                        request_key TEXT UNIQUE NOT NULL, authorized_cents INTEGER NOT NULL,
                        created_at INTEGER NOT NULL
                    )
                """)
                db.execute("CREATE INDEX IF NOT EXISTS retries_by_order ON review_retries(order_id)")
                db.execute("BEGIN IMMEDIATE")
                db.execute("""CREATE TABLE IF NOT EXISTS review_attempts (
                    request_key TEXT PRIMARY KEY, order_id TEXT UNIQUE NOT NULL,
                    model TEXT, listing TEXT, cap INTEGER, deadline INTEGER,
                    revoked INTEGER NOT NULL DEFAULT 0
                )""")
                columns = {row["name"] for row in db.execute("PRAGMA table_info(review_retries)")}
                if "session_id" in columns:
                    db.execute("ALTER TABLE review_retries RENAME TO review_retries_legacy")
                    db.execute("CREATE TABLE review_retries (order_id TEXT NOT NULL REFERENCES review_orders(id), previous_provider_id TEXT PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, authorized_cents INTEGER NOT NULL, created_at INTEGER NOT NULL)")
                    db.execute("INSERT INTO review_retries SELECT r.order_id, r.rejected_provider_id, r.session_id, a.cap, r.authorized_at FROM review_retries_legacy r JOIN review_attempts a ON a.order_id = r.order_id")
                    if db.execute("SELECT COUNT(*) FROM review_retries").fetchone()[0] != db.execute("SELECT COUNT(*) FROM review_retries_legacy").fetchone()[0]:
                        raise RuntimeError("Cannot migrate retry history without authorization")
                    db.execute("CREATE INDEX IF NOT EXISTS retries_v2_by_order ON review_retries(order_id)")
                yield db
        finally:
            db.close()

    @staticmethod
    def _order(db, order_id):
        order = db.execute("""
            SELECT o.*, COALESCE((
                SELECT request_key FROM review_retries WHERE order_id = o.id ORDER BY rowid DESC LIMIT 1
            ), o.id) AS request_key FROM review_orders o WHERE id = ?
        """, (order_id,)).fetchone()
        if order is None:
            raise ReviewError(404, "unknown_order", "Review order was not found.")
        return order

    @staticmethod
    def _unused_address(db, addresses):
        issued = {row[0] for row in db.execute("SELECT service_address FROM review_orders")}
        return next((address for address in addresses if address not in issued), None)
    def has_unused_address(self, addresses):
        if not addresses:
            return False
        with self.transaction() as db:
            return self._unused_address(db, addresses) is not None
    @staticmethod
    def _matching_order(db, browser, summary):
        return db.execute("SELECT o.* FROM review_sessions s JOIN review_orders o ON o.id = s.order_id WHERE s.browser = ? AND o.change_pct = ? AND o.over_budget = ? ORDER BY o.rowid DESC LIMIT 1", (browser, summary["change_pct"], summary["over_budget"])).fetchone()
    def recover_browser(self, browser, summary):
        with self.transaction() as db:
            order = self._matching_order(db, browser, summary)
            return self._order(db, order["id"]) if order else None


    def recover(self, key, summary=None, grant=None):
        with self.transaction() as db:
            return self._recover(db, key, summary, grant)

    def _recover(self, db, key, summary, grant):
        intent = db.execute("SELECT * FROM review_attempts WHERE request_key=?", (key,)).fetchone()
        if intent is None:
            return None
        order = self._order(db, intent["order_id"])
        if summary is not None:
            terms = tuple(intent[k] for k in ("model", "listing", "cap", "deadline"))
            if (order["change_pct"], bool(order["over_budget"])) != (summary["change_pct"], summary["over_budget"]) or terms != (grant or (None,) * 4):
                raise ReviewError(409, "intent_conflict", "This checkout already has different terms.")
        return order

    def create(self, summary, addresses, key=None, grant=None, *, single_checkout=False, browser=None):
        now = int(time.time())
        order_id = secrets.token_urlsafe(24)
        with self.transaction() as db:
            if key:
                existing = self._recover(db, key, summary, grant)
                if existing:
                    return existing
            if browser:
                existing = self._matching_order(db, browser, summary)
                if existing and existing["state"] != "expired" and (existing["state"] != "awaiting_payment" or existing["expires_at"] > now):
                    return self._order(db, existing["id"])
            if single_checkout or key:
                active = db.execute("""SELECT 1 FROM review_orders WHERE
                    (state='awaiting_payment' AND expires_at>?) OR state IN
                    ('payment_confirmed','generating','needs_reconciliation','payment_exception') LIMIT 1""", (now,)).fetchone()
                if active:
                    raise ReviewError(409, "active_checkout", "Recover the existing report order first.")
                paid_failure = db.execute("""SELECT 1 FROM review_orders WHERE state='failed'
                    AND verification IS NOT NULL AND received_zats=expected_zats
                    AND change_pct=? AND over_budget=? LIMIT 1""",
                    (summary["change_pct"], summary["over_budget"])).fetchone()
                if paid_failure:
                    raise ReviewError(409, "paid_report_unavailable", "Payment received. Recover the existing report; do not pay again.")
            issued = {row[0] for row in db.execute("SELECT service_address FROM review_orders")}
            address = next((address for address in addresses if address not in issued), None)
            if address is None:
                raise unavailable("No unused Testnet service addresses are available.")
            db.execute("""
                INSERT INTO review_orders
                (id, created_at, expires_at, state, expected_zats, service_address, change_pct, over_budget)
                VALUES (?, ?, ?, 'awaiting_payment', ?, ?, ?, ?)
            """, (order_id, now, now + ORDER_LIFETIME, FEE_ZATS, address, summary["change_pct"], summary["over_budget"]))
            if key:
                db.execute("INSERT INTO review_attempts VALUES (?,?,?,?,?,?,0)",
                           (key, order_id, *(grant or (None,) * 4)))
            if browser:
                db.execute("INSERT INTO review_sessions (browser, order_id) VALUES (?, ?)", (browser, order_id))
            return self._order(db, order_id)

    def current(self):
        with self.transaction() as db:
            db.execute("UPDATE review_orders SET state='expired' WHERE state='awaiting_payment' AND expires_at<=?", (int(time.time()),))
            rows = db.execute("SELECT * FROM review_orders WHERE state IN ('awaiting_payment','payment_confirmed','generating','needs_reconciliation','payment_exception') LIMIT 2").fetchall()
            if len(rows) > 1:
                raise ReviewError(409, "ambiguous_checkout", "Multiple active orders require operator review.")
            return rows[0] if rows else db.execute("SELECT * FROM review_orders ORDER BY created_at DESC,rowid DESC LIMIT 1").fetchone()

    def revoke(self, order_id):
        with self.transaction() as db:
            order = self._order(db, order_id)
            if order["state"] not in ("awaiting_payment", "payment_confirmed"):
                raise ReviewError(409, "already_closed", "The request can no longer be revoked.")
            db.execute("UPDATE review_attempts SET revoked=1 WHERE order_id=?", (order_id,))
            return order

    def pending_work(self):
        with self.transaction() as db:
            return db.execute("""SELECT o.id,o.state FROM review_orders o
                LEFT JOIN review_attempts a ON a.order_id=o.id
                WHERE (o.state='payment_confirmed' AND a.revoked=0 AND a.deadline>?)
                OR o.state IN ('generating','needs_reconciliation')""", (int(time.time()),)).fetchall()

    def provider_session(self, order_id):
        with self.transaction() as db:
            return self._order(db, order_id)["request_key"]

    def authorize_retry(self, order_id, rejected_id, terms):
        now = int(time.time())
        with self.transaction() as db:
            order = self._order(db, order_id)
            if (order["state"] != "failed" or not order["verification"] or not order["txid"]
                    or order["received_zats"] != order["expected_zats"] or order["provider_order_id"] != rejected_id):
                raise ReviewError(409, "retry_unavailable", "The invoice is not eligible for recovery.")
            if db.execute("SELECT 1 FROM review_retries WHERE order_id=?", (order_id,)).fetchone():
                raise ReviewError(409, "retry_used", "This invoice already had a recovery attempt.")
            session = secrets.token_urlsafe(24)
            db.execute("INSERT INTO review_retries (order_id, previous_provider_id, request_key, authorized_cents, created_at) VALUES (?, ?, ?, ?, ?)", (order_id, rejected_id, session, terms[2], now))
            db.execute("""INSERT INTO review_attempts VALUES (?,?,?,?,?,?,0)
                          ON CONFLICT(order_id) DO UPDATE SET model=excluded.model,listing=excluded.listing,
                          cap=excluded.cap,deadline=excluded.deadline,revoked=0""",
                       (secrets.token_urlsafe(24), order_id, *terms, now + 300))
            db.execute("""UPDATE review_orders SET state='payment_confirmed',provider_order_id=NULL,
                       generation_started_at=NULL,result_text=NULL,charged_cents=NULL,model=NULL WHERE id=?""", (order_id,))

    def read(self, order_id):
        now = int(time.time())
        with self.transaction() as db:
            db.execute("""
                UPDATE review_orders SET state = 'expired'
                WHERE id = ? AND state = 'awaiting_payment' AND expires_at <= ?
            """, (order_id, now))
            return self._order(db, order_id)

    def waiting(self):
        with self.transaction() as db:
            return db.execute("""SELECT * FROM review_orders WHERE (state='awaiting_payment' AND expires_at>?)
                              OR (state='payment_confirmed' AND verification='wallet_verified')""",
                              (int(time.time()),)).fetchall()

    def flag_payment(self, order_id):
        with self.transaction() as db:
            db.execute("""UPDATE review_orders SET state='payment_exception' WHERE id=?
                       AND state IN ('awaiting_payment','payment_confirmed')""", (order_id,))

    def confirm(self, order_id, *, txid, received_zats, address, network, verification="operator_verified", wallet_blocktime=None):
        if network != "testnet":
            raise ReviewError(400, "wrong_network", "Review payments must be on Testnet.")
        if not re.fullmatch(r"[0-9a-fA-F]{64}", txid):
            raise ReviewError(400, "invalid_receipt", "Invalid transaction ID.")
        txid = txid.lower()
        self.read(order_id)
        with self.transaction() as db:
            now = int(time.time())
            order = self._order(db, order_id)
            if address != order["service_address"]:
                raise ReviewError(400, "wrong_address", "The receipt does not match the invoice address.")
            if received_zats != order["expected_zats"]:
                raise ReviewError(400, "wrong_amount", "The receipt must match the exact invoice amount.")
            if order["txid"] == txid:
                return order
            existing = db.execute("SELECT 1 FROM review_orders WHERE txid = ?", (txid,)).fetchone()
            if existing is not None:
                raise ReviewError(409, "reused_payment", "That transaction already belongs to a review order.")
            if wallet_blocktime is None:
                valid = order["state"] == "awaiting_payment" and now < order["expires_at"]
            else:
                valid = (order["state"] in {"awaiting_payment", "expired"}
                         and order["created_at"] <= wallet_blocktime < order["expires_at"])
                verification = "provider_confirmed"
            if not valid:
                raise ReviewError(400, "invalid_state", "This invoice is closed. Reconcile the payment manually.")
            db.execute("""
                UPDATE review_orders SET state = 'payment_confirmed', verification = ?,
                    txid = ?, received_zats = ?, confirmed_at = ?
                WHERE id = ?
            """, (verification, txid, received_zats, now, order_id))
            return self._order(db, order_id)

    def reserve(self, order_id, automatic=None):
        with self.transaction() as db:
            grant = db.execute("SELECT * FROM review_attempts WHERE order_id=? AND model IS NOT NULL", (order_id,)).fetchone()
            if automatic is not None:
                if not grant or grant["revoked"] or grant["deadline"] <= int(time.time()) or tuple(grant[k] for k in ("model","listing","cap")) != automatic:
                    return self._order(db, order_id), False
            elif grant:
                raise ReviewError(409, "automatic_order", "This order uses a separate automation authorization.")
            changed = db.execute("""
                UPDATE review_orders SET state = 'generating', generation_started_at = ?
                WHERE id = ? AND state = 'payment_confirmed'
            """, (int(time.time()), order_id)).rowcount
            return self._order(db, order_id), bool(changed)

    def reserve_retry(self, order_id, previous_id, cap):
        with self.transaction() as db:
            now = int(time.time())
            changed = db.execute("""
                UPDATE review_orders SET state = 'generating', generation_started_at = ?,
                    provider_order_id = NULL
                WHERE id = ? AND state = 'failed' AND provider_order_id = ?
                    AND txid IS NOT NULL AND received_zats = expected_zats AND verification IS NOT NULL
            """, (now, order_id, previous_id)).rowcount
            if not changed:
                raise ReviewError(409, "retry_conflict", "Review the current attempt before authorizing a retry.")
            db.execute("""
                INSERT INTO review_retries (order_id, previous_provider_id, request_key, authorized_cents, created_at)
                VALUES (?, ?, ?, ?, ?)
            """, (order_id, previous_id, secrets.token_urlsafe(24), cap, now))
            return self._order(db, order_id)

    def reconcile_if_stale(self, order_id):
        with self.transaction() as db:
            db.execute("""
                UPDATE review_orders SET state = 'needs_reconciliation'
                WHERE id = ? AND state = 'generating' AND provider_order_id IS NULL
                    AND generation_started_at <= ?
            """, (order_id, int(time.time()) - POST_GRACE))
            return self._order(db, order_id)

    def record_provider_id(self, order_id, provider_id, *, request_key):
        with self.transaction() as db:
            current = self._order(db, order_id)
            if current["request_key"] != request_key:
                return current
            if db.execute("SELECT 1 FROM review_retries WHERE previous_provider_id = ?", (provider_id,)).fetchone():
                raise ReviewError(409, "provider_conflict", "This provider order belongs to an earlier attempt.")
            try:
                db.execute("""
                    UPDATE review_orders SET provider_order_id = ?
                    WHERE id = ? AND state IN ('generating', 'needs_reconciliation')
                        AND provider_order_id IS NULL
                """, (provider_id, order_id))
            except sqlite3.IntegrityError:
                raise ReviewError(409, "provider_conflict", "The provider order is already bound.") from None
            order = self._order(db, order_id)
            if order["provider_order_id"] != provider_id:
                raise ReviewError(409, "provider_conflict", "The provider order does not match the reservation.")
            return order

    def mark_uncertain(self, order_id, *, request_key):
        with self.transaction() as db:
            current = self._order(db, order_id)
            if current["request_key"] != request_key:
                return current
            db.execute("""
                UPDATE review_orders SET state = 'needs_reconciliation'
                WHERE id = ? AND state = 'generating'
            """, (order_id,))
            return self._order(db, order_id)

    def finish(self, order_id, state, text=None, model=None, charged_cents=None, *, expected_provider=None, request_key):
        with self.transaction() as db:
            current = self._order(db, order_id)
            if current["request_key"] != request_key:
                return current
            db.execute("""
                UPDATE review_orders SET state = ?, result_text = ?, model = ?, charged_cents = ?
                WHERE id = ? AND state IN ('generating', 'needs_reconciliation')
                    AND provider_order_id IS NOT NULL AND (? IS NULL OR provider_order_id=?)
            """, (state, text, model, charged_cents, order_id, expected_provider, expected_provider))
            return self._order(db, order_id)

    def list_orders(self):
        with self.transaction() as db:
            return db.execute("SELECT id, state FROM review_orders ORDER BY created_at DESC, rowid DESC").fetchall()

    def accounting(self):
        with self.transaction() as db:
            db.execute("""
                UPDATE review_orders SET state = 'expired'
                WHERE state = 'awaiting_payment' AND expires_at <= ?
            """, (int(time.time()),))
            return db.execute("""
                SELECT state, COUNT(*) AS orders, SUM(COALESCE(received_zats, 0)) AS verified_zats
                FROM review_orders GROUP BY state ORDER BY state
            """).fetchall()


def configured_store():
    path = database_path()
    if path is None:
        raise unavailable()
    return ReviewStore(path)
