//! Local operator tool. Only matched invoice receipts leave this process.
use pepper_sync::wallet::{IronwoodNote, NoteInterface, OutputInterface};
use serde_json::{Value, json};
use std::{collections::HashMap, env, fs, io, time::Duration};
use zcash_keys::address::UnifiedAddress;
use zingolib::{
    config::{ChainType, ClientConfig, WalletConfig},
    lightclient::LightClient,
    wallet::{PerformanceLevel, SyncConfig, TransparentAddressDiscovery, WalletSettings},
};

#[tokio::main]
async fn main() {
    if !matches!(
        tokio::time::timeout(Duration::from_secs(120), scan()).await,
        Ok(Ok(()))
    ) {
        eprintln!("Testnet receipt scan unavailable.");
        std::process::exit(1);
    }
}

async fn scan() -> Result<(), ()> {
    let args: Value = serde_json::from_reader(io::stdin().lock()).map_err(|_| ())?;
    let key =
        fs::read_to_string(env::var_os("HUSHROLL_REPORT_UFVK_FILE").ok_or(())?).map_err(|_| ())?;
    let birthday: u32 = env::var("HUSHROLL_REPORT_BIRTHDAY")
        .map_err(|_| ())?
        .parse()
        .map_err(|_| ())?;
    let tip = args["tip"].as_u64().ok_or(())?;
    if !key.trim().starts_with("uviewtest") || u64::from(birthday) > tip {
        return Err(());
    }
    let mut receivers = HashMap::new();
    for invoice in args["invoices"].as_array().ok_or(())? {
        let ua =
            UnifiedAddress::decode(&ChainType::Testnet, invoice["address"].as_str().ok_or(())?)
                .map_err(|_| ())?;
        let receiver = ua.orchard().ok_or(())?.to_raw_address_bytes();
        if receivers
            .insert(receiver, invoice["id"].as_str().ok_or(())?)
            .is_some()
        {
            return Err(());
        }
    }
    let dir = tempfile::tempdir().map_err(|_| ())?;
    let config = ClientConfig::builder()
        .set_chain_type(ChainType::Testnet)
        .set_wallet_dir(dir.path().to_owned())
        .set_indexer_uri("https://testnet.fastz.cash:443".parse().map_err(|_| ())?)
        .set_wallet_config(WalletConfig::Ufvk {
            ufvk: key.trim().to_owned(),
            birthday,
            wallet_settings: WalletSettings {
                min_confirmations: 1.try_into().unwrap(),
                sync_config: SyncConfig {
                    shutdown_on_completion: true,
                    performance_level: PerformanceLevel::Low,
                    transparent_address_discovery: TransparentAddressDiscovery::default(),
                },
            },
        })
        .build()
        .map_err(|_| ())?;
    let mut client = LightClient::new(config, false).await.map_err(|_| ())?;
    let result = client.sync_to_tip_and_await().await.map_err(|_| ())?;
    let height = u64::from(u32::from(result.sync_end_height));
    if height.abs_diff(tip) > 5 || result.nullifier_retrieval_pending {
        return Err(());
    }
    let mut receipts = vec![];
    let wallet = client.wallet().read().await;
    for note in wallet.wallet_outputs::<IronwoodNote>() {
        if let Some(id) = receivers.get(&note.note().recipient().to_raw_address_bytes()) {
            let tx = wallet.output_transaction(note);
            receipts.push(
                json!({"id":id, "txid":tx.txid().to_string(), "zats":note.value(),
                "confirmed":tx.status().is_confirmed(), "time":tx.datetime()}),
            );
        }
    }
    println!("{}", json!({"network":"testnet","receipts":receipts}));
    Ok(())
}
