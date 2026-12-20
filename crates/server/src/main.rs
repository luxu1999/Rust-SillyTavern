#![forbid(unsafe_code)]

use std::path::PathBuf;

use rst_core::AppPaths;
use rst_server::{ServerConfig, SessionToken, spawn_loopback};
use rst_storage::Storage;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,rst_server=debug,rst_storage=debug".into()),
        )
        .init();

    let paths = AppPaths::from_env_or(PathBuf::from("data"));
    let storage = Storage::open(&paths)?;

    let port = std::env::var("RST_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    let frontend_dist = std::env::var("RST_FRONTEND_DIST").ok().map(PathBuf::from);
    let session_token = std::env::var("RST_DEV_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(SessionToken::from_raw);

    let server = spawn_loopback(
        paths,
        storage,
        ServerConfig {
            port,
            frontend_dist,
            embedded_assets: None,
            session_token,
        },
    )
    .await?;

    println!(
        "Rust-SillyTavern headless server listening on {}",
        server.base_url()
    );
    println!("Bootstrap URL: {}", server.bootstrap_url());

    tokio::signal::ctrl_c().await?;
    server.shutdown().await;
    Ok(())
}
