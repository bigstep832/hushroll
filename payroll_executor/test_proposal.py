"""Offline fixtures for proposal checks and the reservation boundary."""

import tempfile
import unittest
from dataclasses import replace
from pathlib import Path

from payroll_executor.proposal import (
    Approval,
    Output,
    Payment,
    Proposal,
    ProposalMismatch,
    reserve_verified_attempt,
    verify_proposal,
)
from payroll_executor.reservations import Reservations


class ProposalTests(unittest.TestCase):
    def setUp(self):
        first = Payment("recipient-1", 100_000)
        second = Payment("recipient-2", 200_000)
        self.approval = Approval("a" * 64, "payroll-account", (first, second), 5_000)
        self.first = Output(first, "ironwood")
        self.second = Output(second, "ironwood")
        self.change = Output(Payment("change", 1_000), "ironwood", "payroll-account")
        self.proposal = Proposal(
            "testnet", "payroll-account", True, 1, ("ironwood",),
            (self.second, self.change, self.first), 5_000,
        )

    def test_accepts_reordered_exact_payments_and_owned_change(self):
        verify_proposal(self.approval, self.proposal)

    def test_rejects_wrong_chain_wallet_or_transaction_shape(self):
        for changes in (
            {"network": "mainnet"}, {"synced": False}, {"account": "other"},
            {"transaction_count": 2}, {"transaction_count": True},
            {"input_pools": ()}, {"input_pools": ("ironwood", "orchard")},
        ):
            with self.subTest(changes=changes), self.assertRaises(ProposalMismatch):
                verify_proposal(self.approval, replace(self.proposal, **changes))

    def test_rejects_invalid_fees(self):
        for fee in (5_001, -1, True, 5_000.0):
            with self.subTest(fee=fee), self.assertRaises(ProposalMismatch):
                verify_proposal(self.approval, replace(self.proposal, fee_zats=fee))

    def test_rejects_changed_missing_and_extra_outputs(self):
        for outputs in (
            (self.first,),
            (self.first, self.second, self.first),
            (self.first, replace(self.second, pool="transparent")),
            (self.first, replace(self.second, payment=Payment("substitute", 200_000))),
            (self.first, replace(self.second, payment=Payment("recipient-2", 199_999))),
            (self.first, self.second, replace(self.change, change_account="other")),
        ):
            with self.subTest(outputs=outputs), self.assertRaises(ProposalMismatch):
                verify_proposal(self.approval, replace(self.proposal, outputs=outputs))

    def test_proposal_mismatch_leaves_run_available(self):
        with tempfile.TemporaryDirectory() as directory:
            journal = Reservations(Path(directory) / "runs.sqlite3")
            run = journal.arm("2026-12", self.approval.tag, 100, 200)
            with self.assertRaises(ProposalMismatch):
                invalid = replace(self.proposal, fee_zats=5_001)
                reserve_verified_attempt(journal, run, self.approval, invalid, lambda: 100)
            self.assertEqual("armed", journal.status(run))
            self.assertTrue(reserve_verified_attempt(
                journal, run, self.approval, self.proposal, lambda: 100,
            ))
            self.assertFalse(reserve_verified_attempt(
                journal, run, self.approval, self.proposal, lambda: 100,
            ))
