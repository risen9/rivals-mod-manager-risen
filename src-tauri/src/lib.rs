mod archive;
mod game;
mod gamebanana;
mod mods;
mod nexus;

use futures_util::StreamExt;
use game::{GamePaths, GameStatus};
use mods::{InstallMeta, InstalledMod, Library, ModSource, Staged, Store};
use nexus::{NexusUser, NxmLink};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_opener::OpenerExt;
use tokio::io::AsyncWriteExt;

type CmdResult<T> = Result<T, String>;

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub game_path: Option<String>,
    pub nexus_api_key: String,
    pub nexus_user: Option<NexusUser>,
    pub show_adult: bool,
    /// Blur adult thumbnails in the store (only matters when show_adult is on).
    #[serde(default = "yes")]
    pub blur_adult: bool,
    /// Enable mods right after install (DMM behaves this way).
    #[serde(default = "yes")]
    pub auto_enable: bool,
}
fn yes() -> bool {
    true
}

struct AppState {
    data_dir: PathBuf,
    settings: Mutex<Settings>,
    store: Mutex<Store>,
    pending_nxm: Mutex<Vec<String>>,
    /// nxm links seen recently. Windows reports one click twice (through
    /// single-instance and through deep-link), so repeats are dropped.
    recent_nxm: Mutex<Vec<(String, std::time::Instant)>>,
}

impl AppState {
    fn settings_path(&self) -> PathBuf {
        self.data_dir.join("settings.json")
    }
    fn save_settings(&self, s: &Settings) -> CmdResult<()> {
        std::fs::create_dir_all(&self.data_dir).map_err(err)?;
        std::fs::write(self.settings_path(), serde_json::to_vec_pretty(s).map_err(err)?).map_err(err)
    }
    fn game(&self) -> CmdResult<GamePaths> {
        let gp = self.settings.lock().unwrap().game_path.clone().ok_or("Set your Marvel Rivals folder in Settings first.")?;
        let g = GamePaths::new(gp);
        if !g.is_valid() {
            return Err("The Marvel Rivals folder in Settings doesn't look right (no MarvelGame\\Marvel\\Content\\Paks).".into());
        }
        Ok(g)
    }
    fn api_key(&self) -> String {
        self.settings.lock().unwrap().nexus_api_key.clone()
    }
}

// ---------------- settings & game ----------------

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn update_settings(state: State<AppState>, settings: Settings) -> CmdResult<Settings> {
    let mut s = state.settings.lock().unwrap();
    // The user record is only ever set by validate_api_key.
    let user = if settings.nexus_api_key == s.nexus_api_key { s.nexus_user.clone() } else { None };
    *s = Settings { nexus_user: user, ..settings };
    state.save_settings(&s)?;
    Ok(s.clone())
}

#[tauri::command]
fn detect_game(state: State<AppState>) -> Option<String> {
    let found = game::detect();
    if let Some(p) = &found {
        let mut s = state.settings.lock().unwrap();
        if s.game_path.is_none() {
            s.game_path = Some(p.clone());
            state.save_settings(&s).ok();
        }
    }
    found
}

#[tauri::command]
fn game_status(state: State<AppState>) -> GameStatus {
    let gp = state.settings.lock().unwrap().game_path.clone();
    game::status(gp.as_deref())
}

#[tauri::command]
fn open_path(app: AppHandle, state: State<AppState>, which: String) -> CmdResult<()> {
    let g = state.game()?;
    let p = match which.as_str() {
        "mods" => {
            std::fs::create_dir_all(g.mods()).map_err(err)?;
            g.mods()
        }
        "paks" => g.paks(),
        "win64" => g.win64(),
        "game" => g.root.clone(),
        _ => return Err("unknown folder".into()),
    };
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(err)
}

#[tauri::command]
fn launch_game(app: AppHandle, state: State<AppState>, vanilla: bool) -> CmdResult<()> {
    let g = state.game()?;
    {
        let mut st = state.store.lock().unwrap();
        if vanilla { st.vanilla(&g) } else { st.modded(&g) }.map_err(err)?;
    }
    app.opener().open_url(format!("steam://rungameid/{}", game::STEAM_APP_ID), None::<&str>).map_err(err)
}

// ---------------- library ----------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LibraryView {
    library: Library,
    unmanaged: Vec<String>,
    conflicts: Vec<mods::Conflict>,
}

#[tauri::command]
fn get_library(state: State<AppState>) -> LibraryView {
    let mut st = state.store.lock().unwrap();
    let unmanaged = match state.game() {
        Ok(g) => {
            st.reconcile(&g);
            st.unmanaged(&g)
        }
        Err(_) => vec![],
    };
    LibraryView { library: st.lib.clone(), unmanaged, conflicts: st.conflicts() }
}

macro_rules! with_store {
    ($state:expr, |$st:ident, $g:ident| $body:expr) => {{
        let $g = $state.game()?;
        let mut $st = $state.store.lock().unwrap();
        $body.map_err(err)
    }};
}

#[tauri::command]
fn set_mod_enabled(state: State<AppState>, id: String, enabled: bool) -> CmdResult<()> {
    with_store!(state, |st, g| st.set_enabled(&g, &id, enabled))
}

#[tauri::command]
fn uninstall_mod(state: State<AppState>, id: String) -> CmdResult<()> {
    with_store!(state, |st, g| st.uninstall(&g, &id))
}

#[tauri::command]
fn import_unmanaged(state: State<AppState>, stem: String) -> CmdResult<InstalledMod> {
    with_store!(state, |st, g| st.import_unmanaged(&g, &stem))
}

#[tauri::command]
fn delete_unmanaged(state: State<AppState>, stem: String) -> CmdResult<usize> {
    let g = state.game()?;
    state.store.lock().unwrap().delete_unmanaged(&g, &stem).map_err(err)
}

#[tauri::command]
fn open_mod_folder(app: AppHandle, state: State<AppState>, id: String) -> CmdResult<()> {
    let g = state.game()?;
    let dir = state.store.lock().unwrap().mod_dir(&g, &id).map_err(err)?;
    std::fs::create_dir_all(&dir).map_err(err)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(err)
}

#[tauri::command]
async fn backup_mods(state: State<'_, AppState>, dest: String) -> CmdResult<usize> {
    let g = state.game()?;
    tauri::async_runtime::spawn_blocking(move || mods::backup_mods(&g, std::path::Path::new(&dest))).await.map_err(err)?.map_err(err)
}

#[derive(Serialize)]
struct RestoreResult {
    restored: usize,
    skipped: usize,
}

#[tauri::command]
async fn restore_mods(state: State<'_, AppState>, src: String) -> CmdResult<RestoreResult> {
    let g = state.game()?;
    let (restored, skipped) = tauri::async_runtime::spawn_blocking(move || mods::restore_mods(&g, std::path::Path::new(&src))).await.map_err(err)?.map_err(err)?;
    Ok(RestoreResult { restored, skipped })
}

fn dir_size(p: &std::path::Path) -> u64 {
    walkdir::WalkDir::new(p).into_iter().filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()
}

/// Delete leftover downloads and unpacked archives. Returns bytes freed.
#[tauri::command]
fn clear_download_cache(state: State<AppState>) -> u64 {
    let mut dirs = vec![state.data_dir.join("downloads")];
    if let Ok(g) = state.game() {
        dirs.push(g.staging());
    }
    let mut freed = 0;
    for d in dirs {
        freed += dir_size(&d);
        std::fs::remove_dir_all(&d).ok();
    }
    freed
}

#[tauri::command]
fn apply_profile(state: State<AppState>, id: String) -> CmdResult<()> {
    with_store!(state, |st, g| st.apply_profile(&g, &id))
}

#[tauri::command]
fn create_profile(state: State<AppState>, name: String, copy_current: bool) -> CmdResult<mods::Profile> {
    state.store.lock().unwrap().create_profile(&name, copy_current).map_err(err)
}

#[tauri::command]
fn rename_profile(state: State<AppState>, id: String, name: String) -> CmdResult<()> {
    state.store.lock().unwrap().rename_profile(&id, &name).map_err(err)
}

#[tauri::command]
fn delete_profile(state: State<AppState>, id: String) -> CmdResult<()> {
    state.store.lock().unwrap().delete_profile(&id).map_err(err)
}

// ---------------- installing ----------------

/// Install from a local archive or .pak the user picked.
#[tauri::command]
async fn stage_local(state: State<'_, AppState>, path: String) -> CmdResult<Staged> {
    let g = state.game()?;
    let p = PathBuf::from(path);
    tauri::async_runtime::spawn_blocking(move || mods::stage(&g, &p)).await.map_err(err)?.map_err(err)
}

#[tauri::command]
fn finalize_install(state: State<AppState>, staging_id: String, choices: Vec<usize>, meta: InstallMeta) -> CmdResult<InstalledMod> {
    let enable = state.settings.lock().unwrap().auto_enable;
    with_store!(state, |st, g| st.finalize(&g, &staging_id, &choices, meta, enable))
}

#[tauri::command]
fn cancel_install(state: State<AppState>, staging_id: String) -> CmdResult<()> {
    let g = state.game()?;
    state.store.lock().unwrap().discard_staging(&g, &staging_id);
    Ok(())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DownloadEvent {
    id: String,
    provider: String,
    mod_id: i64,
    file_id: i64,
    name: String,
    /// The mod file being downloaded (a component or variant of the mod).
    file_name: String,
    thumbnail_url: Option<String>,
    /// queued | downloading | extracting | choose | installed | error
    status: String,
    received: u64,
    total: u64,
    error: Option<String>,
    staged: Option<Staged>,
    meta: Option<InstallMeta>,
}

impl DownloadEvent {
    fn new(provider: &str, mod_id: i64, file_id: i64, name: String, thumb: Option<String>) -> Self {
        Self {
            id: uuid::Uuid::new_v4().to_string(),
            provider: provider.into(),
            mod_id,
            file_id,
            name,
            file_name: String::new(),
            thumbnail_url: thumb,
            status: "queued".into(),
            received: 0,
            total: 0,
            error: None,
            staged: None,
            meta: None,
        }
    }
}

fn report_error(app: &AppHandle, ev: &mut DownloadEvent, e: anyhow::Error) {
    ev.status = "error".into();
    ev.error = Some(e.to_string());
    app.emit("download", &*ev).ok();
}

/// Download a Nexus file (Premium: API key alone; free: nxm:// key+expires)
/// and install it. Progress goes out as `download` events.
#[tauri::command]
async fn install_from_nexus(app: AppHandle, link: NxmLink) -> CmdResult<()> {
    let mut ev = DownloadEvent::new("nexus", link.mod_id, link.file_id, format!("Nexus mod {}", link.mod_id), None);
    app.emit("download", &ev).ok();
    let res: anyhow::Result<()> = async {
        if !link.game.is_empty() && link.game != nexus::GAME_DOMAIN {
            anyhow::bail!("That link is for {}, not Marvel Rivals.", link.game);
        }
        let key = app.state::<AppState>().api_key();
        let meta = nexus::mod_meta(link.mod_id, link.file_id).await.unwrap_or_default();
        if !meta.name.is_empty() {
            ev.name = meta.name.clone();
        }
        ev.thumbnail_url = meta.thumbnail_url.clone();
        ev.file_name = meta.file_name.clone();
        app.emit("download", &ev).ok();
        let url = nexus::download_url(&key, link.mod_id, link.file_id, link.key.as_deref(), link.expires).await?;
        let install_meta = InstallMeta {
            name: meta.name,
            author: meta.author,
            version: if meta.file_version.is_empty() { meta.version } else { meta.file_version.clone() },
            summary: meta.summary,
            thumbnail_url: meta.thumbnail_url,
            category: meta.category,
            source: Some(ModSource { provider: "nexus".into(), mod_id: link.mod_id, file_id: link.file_id, file_name: meta.file_name, file_version: meta.file_version }),
        };
        download_and_install(&app, &mut ev, &url, install_meta).await
    }
    .await;
    if let Err(e) = res {
        report_error(&app, &mut ev, e);
    }
    Ok(())
}

/// GameBanana files download directly; the UI already has the metadata.
#[tauri::command]
async fn install_from_gamebanana(app: AppHandle, mod_id: i64, file_id: i64, meta: InstallMeta) -> CmdResult<()> {
    let mut ev = DownloadEvent::new("gamebanana", mod_id, file_id, meta.name.clone(), meta.thumbnail_url.clone());
    ev.file_name = meta.source.as_ref().map(|s| s.file_name.clone()).unwrap_or_default();
    app.emit("download", &ev).ok();
    let mut meta = meta;
    let file_name = meta.source.as_ref().map(|s| s.file_name.clone()).unwrap_or_default();
    let file_version = meta.source.as_ref().map(|s| s.file_version.clone()).unwrap_or_default();
    meta.source = Some(ModSource { provider: "gamebanana".into(), mod_id, file_id, file_name, file_version });
    if let Err(e) = download_and_install(&app, &mut ev, &gamebanana::download_url(file_id), meta).await {
        report_error(&app, &mut ev, e);
    }
    Ok(())
}

async fn download_and_install(app: &AppHandle, ev: &mut DownloadEvent, url: &str, meta: InstallMeta) -> anyhow::Result<()> {
    let state = app.state::<AppState>();
    let g = state.game().map_err(anyhow::Error::msg)?;

    let res = reqwest::Client::builder()
        .user_agent(concat!("RivalsModManager/", env!("CARGO_PKG_VERSION")))
        .build()?
        .get(url)
        .send()
        .await?
        .error_for_status()?;
    // Prefer the server's file name (it carries the real extension), else the URL's.
    let from_header = res
        .headers()
        .get(reqwest::header::CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split("filename=").nth(1))
        .map(|f| f.trim_matches(|c| c == '"' || c == ';' || c == ' ').to_string());
    let from_url = res.url().path_segments().and_then(|mut s| s.next_back().map(urlencoding_decode));
    let file_name = from_header
        .or(from_url)
        .filter(|s| !s.is_empty() && !s.contains(['/', '\\']) && s.contains('.'))
        .or_else(|| meta.source.as_ref().map(|s| s.file_name.clone()).filter(|n| n.contains('.')))
        .unwrap_or_else(|| format!("{}-{}.zip", ev.mod_id, ev.file_id));
    let dl_dir = state.data_dir.join("downloads").join(&ev.id);
    tokio::fs::create_dir_all(&dl_dir).await?;
    let dest = dl_dir.join(&file_name);

    ev.total = res.content_length().unwrap_or(0);
    ev.status = "downloading".into();
    app.emit("download", &*ev).ok();
    let mut out = tokio::fs::File::create(&dest).await?;
    let mut stream = res.bytes_stream();
    let mut last = std::time::Instant::now();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        out.write_all(&chunk).await?;
        ev.received += chunk.len() as u64;
        if last.elapsed().as_millis() > 200 {
            app.emit("download", &*ev).ok();
            last = std::time::Instant::now();
        }
    }
    out.flush().await?;
    drop(out);

    ev.status = "extracting".into();
    app.emit("download", &*ev).ok();
    let g2 = GamePaths::new(g.root.clone());
    let dest2 = dest.clone();
    let staged = tauri::async_runtime::spawn_blocking(move || mods::stage(&g2, &dest2)).await??;
    std::fs::remove_dir_all(&dl_dir).ok();

    if staged.scan.options.len() == 1 {
        let enable = state.settings.lock().unwrap().auto_enable;
        let mut st = state.store.lock().unwrap();
        st.finalize(&g, &staged.staging_id, &[0], meta, enable)?;
        ev.status = "installed".into();
    } else {
        ev.status = "choose".into();
        ev.staged = Some(staged);
        ev.meta = Some(meta);
    }
    app.emit("download", &*ev).ok();
    app.emit("library-changed", ()).ok();
    Ok(())
}

fn urlencoding_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={s}").as_bytes()).next().map(|(_, v)| v.to_string()).unwrap_or_else(|| s.to_string())
}

// ---------------- nexus ----------------

#[tauri::command]
async fn nexus_graphql(state: State<'_, AppState>, query: String, variables: Value) -> CmdResult<Value> {
    let key = state.api_key();
    nexus::graphql(&query, variables, Some(&key)).await.map_err(err)
}

#[tauri::command]
async fn gamebanana_get(path: String, query: Vec<(String, String)>) -> CmdResult<Value> {
    gamebanana::get(&path, &query).await.map_err(err)
}

#[tauri::command]
async fn validate_api_key(state: State<'_, AppState>, key: String) -> CmdResult<NexusUser> {
    let user = nexus::validate_key(key.trim()).await.map_err(err)?;
    let mut s = state.settings.lock().unwrap();
    s.nexus_api_key = key.trim().to_string();
    s.nexus_user = Some(user.clone());
    state.save_settings(&s)?;
    Ok(user)
}

/// nxm:// links received before the UI was ready (cold start) or while it was.
#[tauri::command]
fn take_pending_links(state: State<AppState>) -> Vec<NxmLink> {
    let links: Vec<String> = state.pending_nxm.lock().unwrap().drain(..).collect();
    links.iter().filter_map(|l| nexus::parse_nxm(l).ok()).collect()
}

#[tauri::command]
fn register_nxm_handler(app: AppHandle) -> CmdResult<()> {
    app.deep_link().register("nxm").map_err(err)
}

#[tauri::command]
fn is_nxm_handler(app: AppHandle) -> bool {
    app.deep_link().is_registered("nxm").unwrap_or(false)
}

fn queue_links(app: &AppHandle, urls: Vec<String>) {
    let nxm: Vec<String> = urls.into_iter().filter(|u| u.starts_with("nxm://")).collect();
    if nxm.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    let nxm: Vec<String> = {
        let mut recent = state.recent_nxm.lock().unwrap();
        recent.retain(|(_, t)| t.elapsed().as_secs() < 60);
        nxm.into_iter()
            .filter(|u| {
                if recent.iter().any(|(r, _)| r == u) {
                    return false;
                }
                recent.push((u.clone(), std::time::Instant::now()));
                true
            })
            .collect()
    };
    if nxm.is_empty() {
        return;
    }
    state.pending_nxm.lock().unwrap().extend(nxm);
    app.emit("nxm-pending", ()).ok();
    if let Some(w) = app.get_webview_window("main") {
        w.unminimize().ok();
        w.set_focus().ok();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second launch (e.g. Windows opening an nxm:// link) forwards here.
            queue_links(app, argv.into_iter().skip(1).collect());
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let settings: Settings = std::fs::read_to_string(data_dir.join("settings.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Settings { auto_enable: true, blur_adult: true, ..Default::default() });
            let store = Store::load(data_dir.join("library.json"));
            app.manage(AppState { data_dir, settings: Mutex::new(settings), store: Mutex::new(store), pending_nxm: Mutex::new(vec![]), recent_nxm: Mutex::new(vec![]) });

            if let Ok(Some(urls)) = app.deep_link().get_current() {
                queue_links(app.handle(), urls.into_iter().map(|u| u.to_string()).collect());
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                queue_links(&handle, event.urls().into_iter().map(|u| u.to_string()).collect());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            detect_game,
            game_status,
            open_path,
            launch_game,
            get_library,
            set_mod_enabled,
            uninstall_mod,
            import_unmanaged,
            delete_unmanaged,
            open_mod_folder,
            backup_mods,
            restore_mods,
            clear_download_cache,
            apply_profile,
            create_profile,
            rename_profile,
            delete_profile,
            stage_local,
            finalize_install,
            cancel_install,
            install_from_nexus,
            install_from_gamebanana,
            gamebanana_get,
            nexus_graphql,
            validate_api_key,
            take_pending_links,
            register_nxm_handler,
            is_nxm_handler,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Rivals Mod Manager");
}
