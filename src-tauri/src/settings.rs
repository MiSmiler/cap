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
#[serde(default)]
pub struct Settings {
    theme: Theme,
    font_size: u8,
    use_proxy: bool,
    proxy_url: String,
    check_proxy: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::Light,
            font_size: 14,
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
pub struct State {
    last_directory: String,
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
    match read(&home()?.join("state.json"))? {
        None => Ok(State::default()),
        Some(text) => serde_json::from_str(&text)
            .map_err(|_| "Cannot read the last folder from ~/.cap/state.json."),
    }
}

#[tauri::command]
pub async fn remember_directory(directory: String) -> Result<()> {
    let state = State {
        last_directory: directory,
    };
    let json =
        serde_json::to_string_pretty(&state).map_err(|_| "Cannot encode the folder path.")?;
    replace(&home()?.join("state.json"), &json)
        .map_err(|_| "Could not remember the working directory.")
}

#[cfg(test)]
mod tests {
    use super::*;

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
