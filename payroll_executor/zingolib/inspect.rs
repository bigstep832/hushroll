//! Read-only adapter for a fresh proposal from the dedicated payroll wallet.
//! Checked as an example against the pinned Zingolib workspace.

use std::collections::BTreeMap;

use zcash_protocol::{PoolType, ShieldedPool};
use zingolib::config::ChainType;
use zingolib::data::proposal::ProportionalFeeProposal;
use zingolib::lightclient::LightClient;

#[derive(Debug, PartialEq, Eq)]
pub struct CheckedPlan {
    pub fee_zats: u64,
    pub change_zats: u64,
}

/// The caller holds exclusive access to the client and passes the proposal returned
/// by that client for the dedicated account. Approvals use canonical Zcash addresses.
pub fn inspect(
    client: &LightClient,
    proposal: &ProportionalFeeProposal,
    approved: &BTreeMap<String, u64>,
    fee_cap: u64,
) -> Result<CheckedPlan, &'static str> {
    if client.chain_type() != ChainType::Testnet {
        return Err("Expected a Testnet wallet");
    }
    if !(1..=10).contains(&approved.len()) || approved.values().any(|amount| *amount == 0) {
        return Err("Invalid approved outputs");
    }
    let ironwood = PoolType::Shielded(ShieldedPool::Ironwood);
    if proposal.steps().len() != 1 {
        return Err("Expected a one-step payout");
    }
    let step = proposal.steps().first();
    if !step.transparent_inputs().is_empty()
        || !step.prior_step_inputs().is_empty()
        || !step.shielded_inputs().is_some_and(|inputs| {
            inputs
                .notes()
                .iter()
                .all(|note| note.note().pool() == ShieldedPool::Ironwood)
        })
    {
        return Err("Expected Ironwood-only inputs");
    }

    let payments = step.transaction_request().payments();
    if payments.len() != step.payment_pools().len() || payments.len() != approved.len() {
        return Err("Unexpected payment count");
    }
    let mut remaining = approved.clone();
    for (index, payment) in payments {
        if step.payment_pools().get(index) != Some(&ironwood) {
            return Err("Expected Ironwood-only payouts");
        }
        if payment.memo().is_some() {
            return Err("The payroll approval does not include a memo");
        }
        let amount = payment.amount().ok_or("Missing payment amount")?.into_u64();
        if remaining.remove(&payment.recipient_address().to_string()) != Some(amount) {
            return Err("Proposal does not match the approved outputs");
        }
    }

    let balance = step.balance();
    let fee_zats = balance.fee_required().into_u64();
    if fee_zats > fee_cap {
        return Err("Fee exceeds the approved limit");
    }
    let change_zats = balance
        .proposed_change()
        .iter()
        .try_fold(0_u64, |total, change| {
            if change.output_pool() != ironwood {
                return Err("Expected Ironwood-only change");
            }
            total
                .checked_add(change.value().into_u64())
                .ok_or("Invalid change total")
        })?;
    Ok(CheckedPlan {
        fee_zats,
        change_zats,
    })
}

fn main() {}
