use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
use toml_edit::{DocumentMut, Value};
use url::Url;

type Result<T> = std::result::Result<T, &'static str>;

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Theme {
    #[default]
    Light,
    Dark,
    System,
}

#[derive(Deserialize, Serialize)]
struct ModelDefault {
    model: String,
    effort: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(default)]
pub struct Settings {
    theme: Theme,
    font_size: u8,
    model_defaults: std::collections::BTreeMap<String, ModelDefault>,
    use_proxy: bool,
    proxy_url: String,
    check_proxy: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::Light,
            font_size: 14,
            model_defaults: Default::default(),
            use_proxy: false,
            proxy_url: String::new(),
            check_proxy: true,
        }
    }
}

impl Settings {
    fn validate(&self) -> Result<()> {
        if !(12..=24).contains(&self.font_size) {
            return Err("Font size must be between 12 and 24 px.");
        }
        self.proxy()?;
        Ok(())
    }

    pub(crate) fn proxy(&self) -> Result<Option<Url>> {
        if !self.use_proxy {
            return Ok(None);
        }
        const INVALID: &str = "Enter a valid HTTP or HTTPS proxy URL, e.g. http://127.0.0.1:7897.";
        let address = &self.proxy_url;
        let url = Url::parse(address).map_err(|_| INVALID)?;
        if address
            .split_once("://")
            .is_none_or(|(_, rest)| rest.starts_with('/'))
            || address.contains(['\\', '?', '#'])
            || address.contains(char::is_whitespace)
            || !matches!(url.scheme(), "http" | "https")
            || !url.has_host()
            || url.path() != "/"
            || url.port() == Some(0)
        {
            return Err(INVALID);
        }
        Ok(Some(url))
    }
}

#[tauri::command]
pub async fn check_proxy(settings: Settings) -> std::result::Result<(), String> {
    use std::time::Duration;
    use tokio::{net::TcpStream, time::timeout};

    let Some(proxy) = settings.proxy()?.filter(|_| settings.check_proxy) else {
        return Ok(());
    };
    let host = proxy.host_str().expect("Validated proxy host");
    let port = proxy.port_or_known_default().expect("HTTP or HTTPS port");
    let address = host.trim_matches(['[', ']']);
    // Include hostname resolution in the deadline. Never send credentials or HTTP requests.
    match timeout(
        Duration::from_millis(200),
        TcpStream::connect((address, port)),
    )
    .await
    {
        Ok(Ok(_)) => Ok(()),
        _ => Err(format!(
            "Proxy {host}:{port} is unreachable. Start your proxy service or check Settings."
        )),
    }
}

#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub struct State {
    last_directory: String,
    recent: Vec<String>,
}

impl State {
    fn update(&mut self, directory: String, remove: bool) {
        self.recent
            .retain(|entry| !same_directory(entry, &directory));
        if !remove && !directory.is_empty() {
            self.recent.insert(0, directory);
        }
        self.recent.truncate(10);
        self.last_directory = self.recent.first().cloned().unwrap_or_default();
    }
}

pub(crate) fn same_directory(left: &str, right: &str) -> bool {
    #[cfg(windows)]
    let (left, right) = (left.to_lowercase(), right.to_lowercase());
    Path::new(&left) == Path::new(&right)
}

fn home() -> Result<PathBuf> {
    std::env::home_dir()
        .map(|path| path.join(".cap"))
        .ok_or("Cannot locate your home directory.")
}

fn read(path: &Path) -> Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Cannot read the file in ~/.cap. Check permissions and encoding."),
    }
}

fn replace(path: &Path, text: &str) -> io::Result<()> {
    let dir = path.parent().expect("Storage paths include a directory");
    fs::create_dir_all(dir)?;
    let mut file = NamedTempFile::new_in(dir)?;
    file.write_all(text.as_bytes())?;
    file.as_file().sync_all()?;
    file.persist(path)?;
    Ok(())
}

const INVALID_CONFIG: &str = "Cannot parse ~/.cap/config.toml. Check the file before saving.";

fn load(path: &Path) -> Result<Settings> {
    let source = read(path)?.unwrap_or_default();
    let settings: Settings = toml_edit::de::from_str(&source).map_err(|_| INVALID_CONFIG)?;
    settings.validate()?;
    Ok(settings)
}

fn save(path: &Path, settings: Settings) -> Result<()> {
    settings.validate()?;
    let source = read(path)?.unwrap_or_default();
    let mut doc = source.parse::<DocumentMut>().map_err(|_| INVALID_CONFIG)?;
    let theme = match settings.theme {
        Theme::Light => "light",
        Theme::Dark => "dark",
        Theme::System => "system",
    };
    for (key, mut value) in [
        ("theme", Value::from(theme)),
        ("font_size", Value::from(i64::from(settings.font_size))),
        ("use_proxy", Value::from(settings.use_proxy)),
        ("proxy_url", Value::from(settings.proxy_url)),
        ("check_proxy", Value::from(settings.check_proxy)),
    ] {
        if let Some(old) = doc.get(key) {
            *value.decor_mut() = old.as_value().ok_or(INVALID_CONFIG)?.decor().clone();
        }
        doc[key] = value.into();
    }
    for (agent, preference) in settings.model_defaults {
        let entry = &mut doc["model_defaults"][&agent];
        entry["model"] = toml_edit::value(preference.model);
        if let Some(effort) = preference.effort {
            entry["effort"] = toml_edit::value(effort);
        } else if let Some(table) = entry.as_table_like_mut() {
            table.remove("effort");
        }
    }
    replace(path, &doc.to_string())
        .map_err(|_| "Cannot save ~/.cap/config.toml. Check folder permissions.")
}

#[tauri::command]
pub async fn load_settings() -> Result<Settings> {
    load(&home()?.join("config.toml"))
}

#[tauri::command]
pub async fn save_settings(settings: Settings) -> Result<()> {
    save(&home()?.join("config.toml"), settings)
}

#[tauri::command]
pub async fn load_state() -> Result<State> {
    load_folders(&home()?.join("state.json"))
}

fn load_folders(path: &Path) -> Result<State> {
    match read(path)? {
        None => Ok(State::default()),
        Some(text) => {
            let mut state: State = serde_json::from_str(&text)
                .map_err(|_| "Cannot read recent folders from ~/.cap/state.json.")?;
            state.update(state.last_directory.clone(), false);
            Ok(state)
        }
    }
}

#[tauri::command]
pub async fn remember_directory(directory: String, remove: bool) -> Result<Vec<String>> {
    static WRITER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = WRITER.lock().await;
    update_folders(&home()?.join("state.json"), directory, remove)
}

fn update_folders(path: &Path, directory: String, remove: bool) -> Result<Vec<String>> {
    let mut state = load_folders(path)?;
    state.update(directory, remove);
    let json =
        serde_json::to_string_pretty(&state).map_err(|_| "Cannot encode the folder path.")?;
    replace(path, &json).map_err(|_| "Could not save recent folders.")?;
    Ok(state.recent)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_agent_defaults_without_losing_other_agents_or_manual_settings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        fs::write(&path, "font_size = 16\n# custom\nextra = true\n").unwrap();
        let mut settings = load(&path).unwrap();
        for agent in ["agy", "mock"] {
            settings.model_defaults.insert(
                agent.into(),
                ModelDefault {
                    model: agent.into(),
                    effort: Some("medium".into()),
                },
            );
        }
        save(&path, settings).unwrap();
        let mut saved = load(&path).unwrap();
        saved.model_defaults.get_mut("mock").unwrap().effort = None;
        save(&path, saved).unwrap();
        let saved = load(&path).unwrap();
        assert_eq!(
            saved.model_defaults["agy"].effort.as_deref(),
            Some("medium")
        );
        assert_eq!(saved.model_defaults["mock"].effort, None);
        assert_eq!(saved.font_size, 16);
        assert!(fs::read_to_string(path).unwrap().contains("# custom"));
    }

    #[test]
    fn recent_folders_persist_across_reloads_and_migrate_the_last_folder() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        fs::write(&path, r#"{"last_directory":"old"}"#).unwrap();
        assert_eq!(load_folders(&path).unwrap().recent, ["old"]);
        update_folders(&path, "next".into(), false).unwrap();
        assert_eq!(load_folders(&path).unwrap().recent, ["next", "old"]);
        update_folders(&path, "next".into(), true).unwrap();
        assert_eq!(load_folders(&path).unwrap().last_directory, "old");
        update_folders(&path, "old".into(), true).unwrap();
        assert!(load_folders(&path).unwrap().recent.is_empty());
    }

    #[test]
    fn recent_folders_deduplicate_and_evict() {
        let mut state = State::default();
        for n in 0..11 {
            state.update(format!("dir/{n}"), false);
        }
        state.update("dir/5/".into(), false);
        assert_eq!(state.recent.len(), 10);
        assert_eq!(state.recent[0], "dir/5/");
        state.update("dir/5".into(), true);
        assert_eq!(state.recent.len(), 9);
        assert_eq!(state.last_directory, "dir/10");
        assert_eq!(state.recent.last().unwrap(), "dir/1");
    }

    #[test]
    fn preflight_defaults_on_for_existing_configs_and_can_be_disabled() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        fs::write(
            &path,
            "use_proxy = true\nproxy_url = 'http://localhost:7897'\n",
        )
        .unwrap();
        let mut settings = load(&path).unwrap();
        assert!(settings.check_proxy);
        settings.check_proxy = false;
        save(&path, settings).unwrap();
        assert!(!load(&path).unwrap().check_proxy);
    }

    #[test]
    fn checks_each_start_without_exposing_credentials() {
        use std::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let check = |use_proxy, check_proxy_enabled| {
            tauri::async_runtime::block_on(check_proxy(Settings {
                use_proxy,
                check_proxy: check_proxy_enabled,
                proxy_url: format!("http://user:secret@{address}"),
                ..Default::default()
            }))
        };
        check(true, true).unwrap();
        drop(listener);
        let error = check(true, true).unwrap_err();
        assert!(error.contains(&address.to_string()));
        assert!(!error.contains("user:secret"));
        check(false, true).unwrap();
        check(true, false).unwrap();
    }

    #[test]
    fn preserves_manual_settings_and_comments() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        assert_eq!(load(&path).unwrap().font_size, 14);
        fs::write(
            &path,
            "# appearance\nfont_size = 16 # px\n[other]\nkeep = true\n",
        )
        .unwrap();
        let mut settings = load(&path).unwrap();
        settings.font_size = 20;
        save(&path, settings).unwrap();
        assert_eq!(load(&path).unwrap().font_size, 20);
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("# appearance\nfont_size = 20 # px"));
        assert!(text.contains("[other]\nkeep = true"));
    }

    #[test]
    fn refuses_to_overwrite_broken_toml() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.toml");
        fs::write(&path, "[").unwrap();
        assert!(save(&path, Settings::default()).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "[");
    }

    #[test]
    fn validates_only_active_proxy_and_rejects_invalid_sizes() {
        let mut settings = Settings {
            use_proxy: true,
            ..Default::default()
        };
        for address in [
            "",
            "localhost:80",
            "ftp://host",
            "http:///host",
            "http://host:99999",
            "http://host/path",
        ] {
            settings.proxy_url = address.into();
            assert!(settings.validate().is_err());
        }
        settings.use_proxy = false;
        assert!(settings.validate().is_ok());
        settings.proxy_url = "http://127.0.0.1:7890".into();
        settings.use_proxy = true;
        assert!(settings.validate().is_ok());
        settings.font_size = 25;
        assert!(settings.validate().is_err());
    }
}
