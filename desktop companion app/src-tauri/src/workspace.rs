use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    utils::config::BackgroundThrottlingPolicy,
    webview::{DownloadEvent, NewWindowResponse},
    AppHandle, Emitter, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_store::StoreExt;

const LABEL: &str = "workspace";
const ORIGIN: &str = "https://squadhub.in";
const HOME: &str = "https://squadhub.in/app";

pub fn enabled(app: &AppHandle) -> bool {
    app.config().identifier == "in.squadhub.unified"
}

pub fn is_workspace(url: &Url) -> bool {
    url.origin().ascii_serialization() == ORIGIN
}

fn open_external(url: &Url) {
    if matches!(url.scheme(), "https" | "http" | "mailto" | "tel") {
        let _ = open::that_detached(url.as_str());
    }
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let handle = app.clone();
    let show_at_launch = !std::env::args().any(|arg| arg == "--background");
    let fullscreen_at_launch = cfg!(target_os = "macos")
        && show_at_launch
        && app
            .store("settings.json")
            .ok()
            .and_then(|store| store.get("workspace_fullscreen_at_launch"))
            .and_then(|value| value.as_bool())
            .unwrap_or(false);
    let window = WebviewWindowBuilder::new(
        app,
        LABEL,
        WebviewUrl::External(HOME.parse().expect("valid workspace URL")),
    )
    .title("SquadHub")
    .inner_size(1280.0, 832.0)
    .min_inner_size(760.0, 500.0)
    .center()
    .visible(show_at_launch)
    .fullscreen(fullscreen_at_launch)
    .background_throttling(BackgroundThrottlingPolicy::Disabled)
    // Let the webview own HTML5 drag and drop. With Tauri's native handler
    // enabled, Finder file drops are swallowed and emitted as Tauri events
    // nobody listens to, so task attachments, Squad Clips uploads and every
    // other drop zone silently ignore dropped files. Internal drags (task
    // cards, calendar) are unaffected.
    .disable_drag_drop_handler()
    .initialization_script(include_str!("workspace.js"))
    .on_download(|webview, event| match event {
        DownloadEvent::Requested { destination, .. } => {
            webview.url().is_ok_and(|url| is_workspace(&url))
                && webview
                    .app_handle()
                    .path()
                    .download_dir()
                    .is_ok_and(|downloads| destination.parent() == Some(downloads.as_path()))
        }
        _ => true,
    })
    .on_new_window(move |url, _| {
        if is_workspace(&url) {
            let _ = show(&handle, Some(url));
        } else {
            open_external(&url);
        }
        NewWindowResponse::Deny
    })
    .build()?;
    let workspace = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = workspace.hide();
        }
    });
    Ok(())
}

pub fn show(app: &AppHandle, url: Option<Url>) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Some(url) = url.filter(is_workspace) {
            window.navigate(url)?;
        }
        window.show()?;
        window.unminimize()?;
        #[cfg(target_os = "macos")]
        let _ = app.show();
        window.set_focus()?;
    }
    Ok(())
}

#[derive(Clone, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    access_token: String,
    user_id: String,
    user_email: Option<String>,
    display_name: Option<String>,
    user_type: Option<String>,
}

#[derive(Default)]
pub struct SharedSession(Mutex<Option<Session>>);

#[tauri::command]
pub fn publish_workspace_session(
    window: WebviewWindow,
    current: State<'_, SharedSession>,
    session: Option<Session>,
) -> Result<(), String> {
    if window.label() != LABEL || !window.url().is_ok_and(|url| is_workspace(&url)) {
        return Err("Invalid workspace origin".into());
    }
    let changed = {
        let mut current = current.0.lock().map_err(|e| e.to_string())?;
        if *current == session {
            false
        } else {
            *current = session;
            true
        }
    };
    if changed {
        // Only the signal is broadcast. Bundled surfaces fetch the current snapshot.
        window
            .emit("companion:auth-changed", ())
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn workspace_session(current: State<'_, SharedSession>) -> Result<Option<Session>, String> {
    current
        .0
        .lock()
        .map(|session| session.clone())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_workspace(app: AppHandle, path: &str) -> Result<(), String> {
    let url = HOME
        .parse::<Url>()
        .expect("valid workspace URL")
        .join(path)
        .map_err(|e| e.to_string())?;
    if !is_workspace(&url) {
        return Err("Invalid workspace destination".into());
    }
    show(&app, Some(url)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn refresh_workspace_session(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        window
            .eval("window.dispatchEvent(new Event('squadhub:desktop-refresh'))")
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn sign_out_workspace(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(LABEL) {
        window
            .eval(concat!(
                "if (location.origin === 'https://squadhub.in') { ",
                "sessionStorage.setItem('squadhub-desktop-sign-out', '1'); ",
            "window.dispatchEvent(new Event('squadhub:desktop-sign-out')); ",
                "localStorage.removeItem('squadhub-auth'); location.replace('/login'); }"
            ))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
