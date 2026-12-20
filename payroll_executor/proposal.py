"""Checks for the local wallet adapter before it reserves a payout attempt."""

from dataclasses import dataclass

MAX_ZATS = 21_000_000 * 100_000_000


@dataclass(frozen=True)
class Payment:
    # Canonical receiver derived by the wallet, not the original ZIP-321 URI.
    receiver: str
    zats: int


@dataclass(frozen=True)
class Approval:
    tag: str
    account: str
    payments: tuple[Payment, ...]
    max_fee_zats: int


@dataclass(frozen=True)
class Output:
    payment: Payment
    pool: str
    # None for an external recipient. For change, the wallet must prove ownership.
    change_account: str | None = None


@dataclass(frozen=True)
class Proposal:
    network: str
    account: str
    synced: bool
    transaction_count: int
    input_pools: tuple[str, ...]
    outputs: tuple[Output, ...]
    fee_zats: int


class ProposalMismatch(ValueError):
    """A safe error suitable for display without payment details."""


def valid_amount(value, minimum):
    return type(value) is int and minimum <= value <= MAX_ZATS


def verify_proposal(approval, proposal):
    """Validate facts derived from the actual proposal by the trusted wallet."""
    if proposal.network != "testnet" or proposal.synced is not True:
        raise ProposalMismatch("A synchronized Testnet wallet is required.")
    if not approval.account or proposal.account != approval.account:
        raise ProposalMismatch("The proposal uses a different wallet account.")
    if type(proposal.transaction_count) is not int or proposal.transaction_count != 1:
        raise ProposalMismatch("The proposal must contain one transaction.")
    if not proposal.input_pools or any(pool != "ironwood" for pool in proposal.input_pools):
        raise ProposalMismatch("The proposal must spend only from Ironwood.")
    if not valid_amount(approval.max_fee_zats, 0) or not valid_amount(proposal.fee_zats, 0):
        raise ProposalMismatch("Invalid fee.")
    if proposal.fee_zats > approval.max_fee_zats:
        raise ProposalMismatch("The fee exceeds the approved limit.")

    expected = {}
    for payment in approval.payments:
        if not payment.receiver or payment.receiver in expected or not valid_amount(payment.zats, 1):
            raise ProposalMismatch("Invalid approved recipient list.")
        expected[payment.receiver] = payment.zats
    if not 1 <= len(expected) <= 10:
        raise ProposalMismatch("The approved recipient count is out of bounds.")

    for output in proposal.outputs:
        payment = output.payment
        if output.pool != "ironwood" or not payment.receiver or not valid_amount(payment.zats, 1):
            raise ProposalMismatch("Invalid shielded output.")
        if output.change_account is not None:
            if output.change_account != approval.account:
                raise ProposalMismatch("Change must return to the approved account.")
        elif expected.pop(payment.receiver, None) != payment.zats:
            raise ProposalMismatch("The proposal changes the approved recipients or amounts.")
    if expected:
        raise ProposalMismatch("An approved recipient is missing.")
    if sum(output.payment.zats for output in proposal.outputs) + proposal.fee_zats > MAX_ZATS:
        raise ProposalMismatch("The proposal total is out of bounds.")


def reserve_verified_attempt(journal, run_id, approval, proposal, clock):
    """Under the wallet lock, check and reserve the same proposal to be submitted."""
    verify_proposal(approval, proposal)
    return journal.claim(run_id, approval.tag, clock())
