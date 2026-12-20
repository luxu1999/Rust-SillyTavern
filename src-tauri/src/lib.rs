use std::borrow::Cow;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use rust_embed::Embed;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tracing::{error, info};
use url::Url;

use rst_core::AppPaths;
use rst_server::{EmbeddedAssets, RunningServer, ServerConfig, spawn_loopback};
use rst_storage::Storage;

#[derive(Embed)]
#[folder = "../frontend/dist"]
struct FrontendDist;

struct EmbeddedFrontend;

impl EmbeddedAssets for EmbeddedFrontend {
    fn get(&self, path: &str) -> Option<(Cow<'static, [u8]>, String)> {
        let asset = FrontendDist::get(path)?;
        let mime = mime_guess::from_path(path)
            .first_or_octet_stream()
            .essence_str()
            .to_string();
        Some((asset.data, mime))
    }
}

struct ManagedBackend {
    runtime: tokio::runtime::Runtime,
    server: Mutex<Option<RunningServer>>,
}

impl ManagedBackend {
    fn shutdown(&self) {
        if let Ok(mut guard) = self.server.lock()
            && let Some(server) = guard.take()
        {
            self.runtime.block_on(server.shutdown());
            info!("Embedded loopback Axum server stopped cleanly");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,rst_server=info,rst_storage=info".into()),
        )
        .try_init();

    let app = tauri::Builder::default()
        .setup(|app| {
            let default_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("data"));
            let paths = AppPaths::from_env_or(default_data_dir);
            let storage = Storage::open(&paths)?;

            let runtime = tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()?;

            let frontend_dist = std::env::var("RST_FRONTEND_DIST").ok().map(PathBuf::from);
            let server = runtime.block_on(spawn_loopback(
                paths.clone(),
                storage,
                ServerConfig {
                    port: 0,
                    frontend_dist,
                    embedded_assets: Some(Arc::new(EmbeddedFrontend)),
                    session_token: None,
                },
            ))?;

            let bootstrap = server.bootstrap_url();
            let bootstrap_url = Url::parse(&bootstrap)?;
            info!(
                addr = %server.addr,
                data_root = %paths.data_root().display(),
                "Starting Rust-SillyTavern main window"
            );

            app.manage(ManagedBackend {
                runtime,
                server: Mutex::new(Some(server)),
            });

            let builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External(bootstrap_url));

            #[cfg(desktop)]
            let builder = builder
                .title("Rust-SillyTavern")
                .inner_size(1280.0, 820.0)
                .min_inner_size(390.0, 640.0)
                .center();

            builder.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Rust-SillyTavern Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(backend) = app_handle.try_state::<ManagedBackend>() {
                backend.shutdown();
            } else {
                error!("ManagedBackend state missing on exit");
            }
        }
    });
}
