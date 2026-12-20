"""Offline checks. No signer or network is configured."""

import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from payroll_executor.reservations import Reservations


class ReservationTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "runs.sqlite3"
        self.store = Reservations(self.path)
        self.tag = "a" * 64
        self.run = self.store.arm("2026-12", self.tag, 100, 200)

    def test_import_is_idempotent_after_cancel(self):
        self.assertTrue(self.store.cancel(self.run))
        self.assertEqual(self.run, self.store.arm("2026-12", self.tag, 100, 200))
        self.assertFalse(self.store.claim(self.run, self.tag, 100))
        self.assertNotEqual(self.run, self.store.arm("2026-12", "b" * 64, 100, 200))

    def test_duplicate_period_and_changed_approval_are_rejected(self):
        with self.assertRaises(ValueError):
            self.store.arm("2026-12", "b" * 64, 100, 200)
        with self.assertRaises(ValueError):
            self.store.arm("2026-12", self.tag, 100, 250)
        self.assertFalse(self.store.claim(self.run, "b" * 64, 100))

    def test_window_expires_at_end(self):
        self.assertFalse(self.store.claim(self.run, self.tag, 99))
        self.assertEqual("armed", self.store.status(self.run))
        self.assertFalse(self.store.claim(self.run, self.tag, 200))
        self.assertEqual("expired", self.store.status(self.run))

    def test_one_attempt_and_restart(self):
        def claim(_index):
            return Reservations(self.path).claim(self.run, self.tag, 100)

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual([False, True], sorted(pool.map(claim, range(2))))
        reopened = Reservations(self.path)
        self.assertFalse(reopened.cancel(self.run))
        self.assertTrue(reopened.interrupt(self.run))
        self.assertFalse(reopened.claim(self.run, self.tag, 101))
        self.assertEqual("needs_reconciliation", reopened.status(self.run))

    def test_cancel_and_claim_cannot_both_win(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            cancelled = pool.submit(self.store.cancel, self.run)
            claimed = pool.submit(self.store.claim, self.run, self.tag, 100)
            self.assertNotEqual(cancelled.result(), claimed.result())

    def test_submission_is_not_confirmation(self):
        self.assertFalse(self.store.record_submission(self.run, "b" * 64))
        self.assertTrue(self.store.claim(self.run, self.tag, 100))
        self.assertTrue(self.store.record_submission(self.run, "b" * 64))
        self.assertEqual("submitted", self.store.status(self.run))
        self.assertFalse(self.store.claim(self.run, self.tag, 101))
