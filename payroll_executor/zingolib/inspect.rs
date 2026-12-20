//! Read-only adapter for a fresh proposal from the dedicated payroll wallet.
//! Checked as an example against the pinned Zingolib workspace.

use std::collections::BTreeMap;

use std::num::NonZeroU32;
use std::time::Duration;
use zcash_protocol::{PoolType, ShieldedPool};

use zcash_client_backend::data_api::error::Error as ProposalError;
use zcash_client_backend::zip321::TransactionRequest;
use zingolib::config::{ChainType, ClientConfig, WalletConfig};
use zingolib::data::proposal::ProportionalFeeProposal;
use zingolib::lightclient::LightClient;
use zingolib::wallet::error::ProposeSendError;
use zingolib::wallet::{PerformanceLevel, SyncConfig, TransparentAddressDiscovery, WalletSettings};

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

#[tokio::main]
async fn main() {
    match tokio::time::timeout(Duration::from_secs(120), sync_probe()).await {
        Ok(Ok(())) => {}
        Ok(Err(stage)) => {
            eprintln!("Testnet verification stopped: {stage}");
            std::process::exit(1);
        }
        Err(_) => {
            eprintln!("Testnet verification timed out.");
            std::process::exit(1);
        }
    }
}

async fn sync_probe() -> Result<(), &'static str> {
    let mut args = std::env::args().skip(1);
    let server = match args.next().as_deref() {
        Some("fastz") => "https://testnet.fastz.cash:443",
        Some("rocks") => "https://testnet.zec.rocks:443",
        _ => return Err("usage: hushroll_inspect <fastz|rocks> <recent Testnet height>"),
    };
    let height = args
        .next()
        .and_then(|arg| arg.parse::<u32>().ok())
        .filter(|height| *height >= 4_726_000)
        .ok_or("use a recent NU8 Testnet height")?;
    if args.next().is_some() {
        return Err("unexpected arguments");
    }
    let directory = tempfile::tempdir().map_err(|_| "temporary wallet directory unavailable")?;
    let settings = WalletSettings {
        sync_config: SyncConfig {
            transparent_address_discovery: TransparentAddressDiscovery::default(),
            performance_level: PerformanceLevel::Low,
            shutdown_on_completion: true,
        },
        min_confirmations: NonZeroU32::new(3).unwrap(),
    };
    let config = ClientConfig::builder()
        .set_chain_type(ChainType::Testnet)
        .set_wallet_dir(directory.path().to_owned())
        .set_indexer_uri(server.parse().map_err(|_| "invalid built-in indexer URI")?)
        .set_wallet_config(WalletConfig::NewSeed {
            no_of_accounts: NonZeroU32::new(1).unwrap(),
            chain_height: height,
            wallet_settings: settings,
        })
        .build()
        .map_err(|_| "invalid test wallet configuration")?;
    let mut client = LightClient::new(config, false)
        .await
        .map_err(|_| "cannot create temporary wallet or connect to assigned server")?;
    let result = client
        .sync_to_tip_and_await()
        .await
        .map_err(|_| "wallet sync failed")?;
    let tip = u32::from(result.sync_end_height);
    if tip < height.saturating_sub(2) || result.nullifier_retrieval_pending {
        return Err("wallet sync is incomplete or behind the reference height");
    }
    println!(
        "Ephemeral Testnet wallet synced through block {tip}; scanned {} blocks.",
        result.blocks_scanned
    );

    let addresses = client.unified_addresses_json().await;
    let address = addresses
        .members()
        .find_map(|row| row["encoded_address"].as_str())
        .ok_or("temporary wallet did not derive an address")?;
    let request = TransactionRequest::from_uri(&format!("zcash:{address}?amount=0.001"))
        .map_err(|_| "temporary wallet request failed validation")?;
    match client.preview_send(request, zip32::AccountId::ZERO).await {
        Err(ProposeSendError::Proposal(err))
            if matches!(*err, ProposalError::InsufficientFunds { .. }) =>
        {
            println!("Proposal correctly declined: fresh wallet has insufficient funds.");
            Ok(())
        }
        _ => Err("the empty wallet returned an unexpected proposal result"),
    }
}
