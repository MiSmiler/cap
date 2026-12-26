mod approval;
mod history;
mod turn;

use crate::settings::{self, Settings};
use agent_client_protocol::{
    Agent, ByteStreams, Client,
    schema::ProtocolVersion,
    v1::{
        ConnectionTo,
        schema::{
            InitializeRequest, NewSessionRequest, RequestPermissionRequest, SessionConfigOption,
            SessionId, SessionNotification, SessionUpdate,
        },
    },
};
use serde::Serialize;
use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::ipc::Channel;
use tokio::{
    process::Command,
    sync::{mpsc, oneshot},
    task::JoinHandle,
    time::timeout,
};
use tokio_util::compat::{TokioAsyncReadCompatExt, TokioAsyncWriteCompatExt};
use turn::{Action, Delta};

#[derive(Serialize, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Creating,
    Options { options: Vec<SessionConfigOption> },
    Ready { id: SessionId },
    Sessions { entries: Vec<history::Entry> },
    History { items: Vec<history::Item> },
    LoadFailed { message: &'static str },
    Text { text: String },
    Turn { turn: u32, event: Delta },
    PermissionCancelled,
    Title { title: String },
    Failed { message: &'static str },
}

type Publish = Arc<dyn Fn(Event) + Send + Sync>;

// The SDK may dispatch a notification before the new-session future resumes.
#[derive(Default)]
struct Inbox {
    session: Option<SessionId>,
    active: Option<u32>,
    has_prompted: bool,
    stopping: bool,
    finished: std::collections::HashSet<String>,
    approvals: HashMap<u64, approval::Pending>,
    pending: Vec<SessionNotification>,
}

impl Inbox {
    fn receive(&mut self, notification: SessionNotification, publish: &Publish) {
        let Some(id) = &self.session else {
            self.pending.push(notification);
            return;
        };
        if id != &notification.session_id {
            return;
        }
        if let SessionUpdate::ConfigOptionUpdate(update) = notification.update {
            publish(Event::Options {
                options: update.config_options,
            });
            return;
        }
        if let SessionUpdate::SessionInfoUpdate(info) = notification.update {
            if let Some(title) = info.title.as_opt_ref() {
                publish(Event::Title {
                    title: title.cloned().unwrap_or_default(),
                });
            }
            return;
        }
        let Some(event) = turn::convert(notification.update) else {
            return;
        };
        if let Some(turn) = self.active {
            if let Delta::Update { id, changes } = &event
                && matches!(changes.status, Some("done" | "failed"))
            {
                self.finished.insert(id.clone());
                self.expire(Some(id), publish);
            }
            publish(Event::Turn { turn, event });
        } else if !self.has_prompted
            && let Delta::Text { text, .. } = event
        {
            publish(Event::Text { text });
        }
    }

    fn ready(&mut self, id: SessionId, publish: &Publish) {
        self.session = Some(id.clone());
        publish(Event::Ready { id });
        for notification in std::mem::take(&mut self.pending) {
            self.receive(notification, publish);
        }
    }
}

async fn protocol(
    transport: impl agent_client_protocol::ConnectTo<Client> + 'static,
    directory: PathBuf,
    publish: Publish,
    mut actions: mpsc::Receiver<Action>,
    slot: Arc<history::Slot>,
) {
    let inbox = Arc::new(Mutex::new(Inbox::default()));
    let updates = inbox.clone();
    let notify = publish.clone();
    let permissions = publish.clone();
    let requests = inbox.clone();
    let mut failure = "ACP initialization failed. Check agy and your sign-in.";
    let stage = &mut failure;
    let send = publish.clone();
    let _ = Client
        .v1()
        .on_receive_notification(
            async move |notification: SessionNotification, _cx| {
                updates.lock().unwrap().receive(notification, &notify);
                Ok(())
            },
            agent_client_protocol::on_receive_notification!(),
        )
        .on_receive_request(
            async move |request: RequestPermissionRequest, responder, _cx| {
                requests.lock().unwrap().request(
                    Arc::downgrade(&requests),
                    request,
                    responder,
                    &permissions,
                )
            },
            agent_client_protocol::on_receive_request!(),
        )
        .connect_with(transport, async move |connection: ConnectionTo<Agent>| {
            let Ok(init) = timeout(
                Duration::from_secs(15),
                connection
                    .send_request(InitializeRequest::new(ProtocolVersion::V1))
                    .block_task(),
            )
            .await
            else {
                *stage = "ACP initialization timed out.";
                return Ok(());
            };
            let init = init?;
            if init.protocol_version != ProtocolVersion::V1 {
                *stage = "The agent does not support ACP v1.";
                return Ok(());
            }
            let id = if slot.resume {
                if !init.agent_capabilities.load_session
                    || init.agent_capabilities.session_capabilities.list.is_none()
                {
                    *stage = "This agent does not support listing and loading sessions.";
                    return Ok(());
                }
                match history::select(&connection, &directory, &slot, &inbox, &send, &mut actions)
                    .await
                {
                    Ok(id) => id,
                    Err(message) => {
                        *stage = message;
                        return Ok(());
                    }
                }
            } else {
                *stage = "Could not create the ACP session. Check the folder and your sign-in.";
                send(Event::Creating);
                let Ok(result) = timeout(
                    Duration::from_secs(30),
                    connection
                        .send_request(NewSessionRequest::new(directory))
                        .block_task(),
                )
                .await
                else {
                    *stage = "ACP session creation timed out.";
                    return Ok(());
                };
                let result = result?;
                let id = result.session_id;
                if let Some(options) = result.config_options {
                    send(Event::Options { options });
                }
                if !slot.claim(&id) {
                    *stage = "This session is already open.";
                    return Ok(());
                }
                id
            };
            *stage = "The agent connection closed.";
            {
                let mut inbox = inbox.lock().unwrap();
                if slot.resume {
                    inbox.replay(&id, &send);
                }
                inbox.ready(id.clone(), &send);
            }
            turn::run(connection, id, &inbox, &send, actions).await
        })
        .await;
    // SDK errors can include command output or other sensitive agent data.
    publish(Event::Failed { message: failure });
}

fn executable() -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join(if cfg!(windows) { "agy.exe" } else { "agy" }))
        .find(|path| path.is_file())
}

fn command(executable: &Path, directory: &Path, proxy: Option<&url::Url>) -> Command {
    let mut cmd = Command::new(executable);
    cmd.arg("acp")
        .current_dir(directory)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    if let Some(proxy) = proxy {
        let mut bypass = Vec::new();
        for key in ["no_proxy", "NO_PROXY"] {
            if let Ok(list) = env::var(key) {
                for item in list.split([',', ' ', '\t']).filter(|s| !s.is_empty()) {
                    if !bypass.iter().any(|entry| entry == item) {
                        bypass.push(item.to_owned());
                    }
                }
            }
        }
        for local in ["localhost", "127.0.0.1", "::1"] {
            if !bypass.iter().any(|item| item == local) {
                bypass.push(local.to_owned());
            }
        }
        for key in ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"] {
            cmd.env(key, proxy.as_str());
        }
        cmd.env("NO_PROXY", bypass.join(","))
            .env("no_proxy", bypass.join(","));
    }
    cmd
}

struct Job {
    _slot: Arc<history::Slot>,
    actions: mpsc::Sender<Action>,
    close: oneshot::Sender<()>,
    task: JoinHandle<()>,
}

impl Job {
    async fn stop(self) {
        let _ = self.actions.try_send(Action::Close);
        let mut task = self.task;
        if timeout(Duration::from_millis(150), &mut task)
            .await
            .is_err()
        {
            let _ = self.close.send(());
            let _ = task.await;
        }
    }
}

#[derive(Default)]
pub struct Sessions(tokio::sync::Mutex<HashMap<u32, Job>>, history::Registry);

impl Sessions {
    pub fn shutdown(&self) {
        tauri::async_runtime::block_on(self.stop_all());
    }

    pub async fn stop_all(&self) {
        let mut jobs = self.0.lock().await;
        let mut stops = tokio::task::JoinSet::new();
        for (_, job) in jobs.drain() {
            stops.spawn(job.stop());
        }
        while stops.join_next().await.is_some() {}
    }
}

#[tauri::command]
pub async fn start_agent(
    directory: String,
    settings: Settings,
    events: Channel<Event>,
    resume: Option<bool>,
    sessions: tauri::State<'_, Sessions>,
) -> Result<u32, String> {
    let directory = PathBuf::from(directory);
    if !directory.is_absolute() {
        return Err("Choose an absolute working directory.".into());
    }
    let executable = executable()
        .ok_or("Could not find agy on PATH. Install Antigravity CLI and restart Cap.")?;
    let proxy = settings.proxy()?;
    let mut jobs = sessions.0.lock().await;
    let id = events.id();
    if jobs.contains_key(&id) {
        return Err("This session is already running.".into());
    }
    settings::check_proxy(settings).await?;
    let mut child = command(&executable, &directory, proxy.as_ref())
        .spawn()
        .map_err(|_| "Could not start agy acp. Check the folder and executable permissions.")?;
    let transport = ByteStreams::new(
        child.stdin.take().unwrap().compat_write(),
        child.stdout.take().unwrap().compat(),
    );
    let (close, closed) = oneshot::channel();
    let (actions, receiver) = mpsc::channel(4);
    let slot = Arc::new(history::Slot::new(
        sessions.1.clone(),
        resume.unwrap_or_default(),
    ));
    let active_slot = slot.clone();
    let task = tokio::spawn(async move {
        let publish: Publish = Arc::new(move |event| {
            let _ = events.send(event);
        });
        tokio::select! {
            biased;
            _ = closed => (),
            _ = protocol(transport, directory, publish, receiver, active_slot) => (),
        }
        // Closing the transport signals EOF. Bound the wait for an unresponsive agent.
        if timeout(Duration::from_millis(500), child.wait())
            .await
            .is_err()
        {
            let _ = child.kill().await;
        }
    });
    jobs.insert(
        id,
        Job {
            _slot: slot,
            close,
            task,
            actions,
        },
    );
    Ok(id)
}

impl Sessions {
    async fn dispatch(&self, id: u32, action: Action) -> Result<(), &'static str> {
        let jobs = self.0.lock().await;
        let job = jobs.get(&id).ok_or("Session not found.")?;
        job.actions
            .try_send(action)
            .map_err(|_| "Agent is unavailable.")
    }
}

#[tauri::command]
pub async fn load_session(
    id: u32,
    session_id: String,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), &'static str> {
    sessions.dispatch(id, Action::Load(session_id.into())).await
}

#[tauri::command]
pub async fn configure_session(
    id: u32,
    config_id: String,
    value: String,
    sessions: tauri::State<'_, Sessions>,
) -> Result<Vec<SessionConfigOption>, &'static str> {
    let (reply, result) = oneshot::channel();
    sessions
        .dispatch(
            id,
            Action::Configure {
                config_id,
                value,
                reply,
            },
        )
        .await?;
    result.await.map_err(|_| "Session unavailable.")?
}

#[tauri::command]
pub async fn send_prompt(
    id: u32,
    turn: u32,
    text: String,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), &'static str> {
    if text.trim().is_empty() {
        return Err("Empty prompt.");
    }
    let (accepted, result) = oneshot::channel();
    sessions
        .dispatch(
            id,
            Action::Prompt {
                turn,
                text,
                accepted,
            },
        )
        .await?;
    match result.await {
        Ok(true) => Ok(()),
        Ok(false) => Err("Agent is busy."),
        Err(_) => Err("Agent disconnected."),
    }
}

#[tauri::command]
pub async fn cancel_prompt(
    id: u32,
    turn: u32,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), &'static str> {
    sessions.dispatch(id, Action::Cancel { turn }).await
}

#[tauri::command]
pub async fn choose_permission(
    id: u32,
    key: u64,
    option: String,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), &'static str> {
    let (accepted, result) = oneshot::channel();
    sessions
        .dispatch(
            id,
            Action::Choose {
                key,
                option,
                accepted,
            },
        )
        .await?;
    if result.await == Ok(true) {
        Ok(())
    } else {
        Err("Permission is no longer available.")
    }
}

#[tauri::command]
pub async fn end_agent(id: u32, sessions: tauri::State<'_, Sessions>) -> Result<(), ()> {
    let mut jobs = sessions.0.lock().await;
    if let Some(job) = jobs.remove(&id) {
        job.stop().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
