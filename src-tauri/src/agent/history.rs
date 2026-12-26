use super::{
    Action, Agent, ConnectionTo, Delta, Duration, Event, Inbox, Mutex, Path, Publish, SessionId,
    SessionUpdate, mpsc, timeout, turn,
};
use agent_client_protocol::v1::schema::{ContentBlock, ListSessionsRequest, LoadSessionRequest};
use serde::Serialize;
use std::{collections::HashSet, sync::Arc};

// One registry per agent type. Keep the claim until the job has stopped, even
// when the transport disconnects while the tab is still displaying its history.
pub(super) type Registry = Arc<Mutex<HashSet<SessionId>>>;

#[derive(Default)]
pub(super) struct Slot {
    pub(super) registry: Registry,
    pub(super) resume: bool,
    claimed: Mutex<Option<SessionId>>,
}

impl Slot {
    pub(super) fn new(registry: Registry, resume: bool) -> Self {
        Self {
            registry,
            resume,
            claimed: Mutex::default(),
        }
    }

    pub(super) fn claim(&self, id: &SessionId) -> bool {
        let mut held = self.claimed.lock().unwrap();
        if held.is_some() || !self.registry.lock().unwrap().insert(id.clone()) {
            return false;
        }
        *held = Some(id.clone());
        true
    }

    fn release(&self) {
        if let Some(id) = self.claimed.lock().unwrap().take() {
            self.registry.lock().unwrap().remove(&id);
        }
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.release();
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: SessionId,
    title: Option<String>,
    updated_at: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Item {
    User {
        text: String,
        #[serde(rename = "messageId")]
        message_id: Option<String>,
    },
    Agent {
        event: Delta,
    },
}

impl Inbox {
    pub(super) fn replay(&mut self, id: &SessionId, publish: &Publish) {
        let mut items = Vec::new();
        for notification in self.pending.drain(..).filter(|n| &n.session_id == id) {
            match notification.update {
                SessionUpdate::UserMessageChunk(chunk) => {
                    let text = match chunk.content {
                        ContentBlock::Text(content) => content.text,
                        _ => "[Attachment]".to_string(),
                    };
                    items.push(Item::User {
                        text,
                        message_id: chunk.message_id.map(|value| value.0.to_string()),
                    });
                }
                SessionUpdate::ConfigOptionUpdate(update) => {
                    publish(Event::Options {
                        options: update.config_options,
                    });
                }
                SessionUpdate::SessionInfoUpdate(info) => {
                    if let Some(Some(title)) = info.title.as_opt_ref() {
                        publish(Event::Title {
                            title: title.clone(),
                        });
                    }
                }
                update => {
                    if let Some(event) = turn::convert(update) {
                        items.push(Item::Agent { event });
                    }
                }
            }
        }
        publish(Event::History { items });
    }
}

pub(super) async fn select(
    connection: &ConnectionTo<Agent>,
    directory: &Path,
    slot: &Slot,
    inbox: &Mutex<Inbox>,
    send: &Publish,
    actions: &mut mpsc::Receiver<Action>,
) -> Result<SessionId, &'static str> {
    let mut entries = Vec::new();
    let mut listed = HashSet::new();
    let mut cursors = HashSet::new();
    let mut cursor = None;
    loop {
        let mut request = ListSessionsRequest::new();
        request.cwd = Some(directory.to_owned());
        request.cursor = cursor;
        let response = timeout(
            Duration::from_secs(30),
            connection.send_request(request).block_task(),
        )
        .await
        .map_err(|_| "Listing sessions timed out.")?
        .map_err(|_| "Could not list sessions.")?;
        for entry in response.sessions {
            if crate::settings::same_directory(
                &entry.cwd.to_string_lossy(),
                &directory.to_string_lossy(),
            ) && listed.insert(entry.session_id.clone())
            {
                entries.push(Entry {
                    id: entry.session_id,
                    title: entry.title,
                    updated_at: entry.updated_at,
                });
            }
        }
        let Some(next) = response.next_cursor.filter(|value| !value.is_empty()) else {
            break;
        };
        if !cursors.insert(next.clone()) {
            return Err("The agent repeated a session list cursor.");
        }
        cursor = Some(next);
    }
    send(Event::Sessions { entries });
    loop {
        let action = tokio::select! {
            _ = connection.incoming_closed() => return Err("Agent disconnected. Reconnect to try again."),
            action = actions.recv() => action,
        };
        let Some(Action::Load(id)) = action else {
            return Err("Session selection closed.");
        };
        if !listed.contains(&id) {
            send(Event::LoadFailed {
                message: "Session not found in this folder.",
            });
            continue;
        }
        if !slot.claim(&id) {
            send(Event::LoadFailed {
                message: "This session is already open or closing.",
            });
            continue;
        }
        // Notifications precede the load response. Only commit a successful replay.
        inbox.lock().unwrap().pending.clear();
        let request = LoadSessionRequest::new(id.clone(), directory);
        let loaded = timeout(
            Duration::from_secs(60),
            connection.send_request(request).block_task(),
        )
        .await
        .map_err(|_| "Loading the session timed out. Reconnect to try again.")?;
        if let Ok(response) = loaded {
            if let Some(options) = response.config_options {
                send(Event::Options { options });
            }
            return Ok(id);
        }
        slot.release();
        inbox.lock().unwrap().pending.clear();
        send(Event::LoadFailed {
            message: "Could not load this session. Try again or choose another session.",
        });
    }
}
