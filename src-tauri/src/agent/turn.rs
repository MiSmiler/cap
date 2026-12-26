use super::{Agent, ConnectionTo, Event, Inbox, Publish, SessionId};
use agent_client_protocol::v1::schema::{
    CancelNotification, ContentBlock, ContentChunk, PermissionOption, PromptRequest,
    SessionConfigOption, SessionUpdate, SetSessionConfigOptionRequest, StopReason, TextContent,
    ToolCallContent, ToolCallStatus, ToolCallUpdateFields,
};
use serde::Serialize;
use std::sync::Mutex;
use tokio::sync::{mpsc, oneshot};

pub(super) enum Action {
    Close,
    Load(SessionId),
    Configure {
        config_id: String,
        value: String,
        reply: oneshot::Sender<Result<Vec<SessionConfigOption>, &'static str>>,
    },
    Choose {
        key: u64,
        option: String,
        accepted: oneshot::Sender<bool>,
    },
    Prompt {
        turn: u32,
        text: String,
        accepted: oneshot::Sender<bool>,
    },
    Cancel {
        turn: u32,
    },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) status: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    input: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Delta {
    Text {
        text: String,
        message_id: Option<String>,
    },
    Thought {
        text: String,
        message_id: Option<String>,
    },
    Update {
        id: String,
        changes: Changes,
    },
    Permission {
        key: u64,
        id: String,
        changes: Changes,
        options: Vec<PermissionOption>,
    },
    Resolved {
        key: u64,
        option: Option<String>,
    },
    Notice {
        message: &'static str,
    },
    Finish {
        result: &'static str,
        message: Option<&'static str>,
    },
}

fn status(value: ToolCallStatus) -> &'static str {
    match value {
        ToolCallStatus::Completed => "done",
        ToolCallStatus::Failed => "failed",
        ToolCallStatus::Pending | ToolCallStatus::InProgress => "running",
        _ => "unknown",
    }
}

fn details(contents: Vec<ToolCallContent>) -> String {
    contents
        .into_iter()
        .filter_map(|item| match item {
            ToolCallContent::Content(content) => match content.content {
                ContentBlock::Text(text) => Some(text.text),
                _ => None,
            },
            ToolCallContent::Diff(diff) => {
                Some(format!("{}\n{}", diff.path.display(), diff.new_text))
            }
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn pretty(value: serde_json::Value) -> String {
    match value {
        serde_json::Value::String(text) => text,
        value => format!("{value:#}"),
    }
}

fn chunk(value: ContentChunk, thought: bool) -> Option<Delta> {
    let ContentBlock::Text(content) = value.content else {
        return None;
    };
    let message_id = value.message_id.map(|id| id.0.to_string());
    let text = content.text;
    Some(if thought {
        Delta::Thought { text, message_id }
    } else {
        Delta::Text { text, message_id }
    })
}

pub(super) fn fields(fields: ToolCallUpdateFields) -> Changes {
    Changes {
        title: fields.title,
        status: fields.status.map(status),
        detail: fields.content.map(details),
        input: fields.raw_input.map(pretty),
        output: fields.raw_output.map(pretty),
    }
}

pub(super) fn convert(update: SessionUpdate) -> Option<Delta> {
    match update {
        SessionUpdate::AgentMessageChunk(value) => chunk(value, false),
        SessionUpdate::AgentThoughtChunk(value) => chunk(value, true),
        SessionUpdate::ToolCall(tool) => Some(Delta::Update {
            id: tool.tool_call_id.0.to_string(),
            changes: Changes {
                title: Some(tool.title),
                status: Some(status(tool.status)),
                detail: (!tool.content.is_empty()).then(|| details(tool.content)),
                input: tool.raw_input.map(pretty),
                output: tool.raw_output.map(pretty),
            },
        }),
        SessionUpdate::ToolCallUpdate(tool) => Some(Delta::Update {
            id: tool.tool_call_id.0.to_string(),
            changes: fields(tool.fields),
        }),
        _ => None,
    }
}

fn finish(reason: Option<StopReason>, stopping: bool) -> Delta {
    let (result, message) = match reason {
        Some(StopReason::EndTurn) => ("done", None),
        Some(StopReason::Cancelled) if stopping => ("stopped", None),
        Some(StopReason::Cancelled) => ("failed", Some("The agent cancelled this turn.")),
        Some(StopReason::MaxTokens) => ("done", Some("The reply reached the token limit.")),
        Some(StopReason::MaxTurnRequests) => ("done", Some("The agent reached its request limit.")),
        Some(StopReason::Refusal) => (
            "failed",
            Some("The agent declined this prompt. It won't be included in future context."),
        ),
        _ => (
            "failed",
            Some("The prompt failed. Check your connection and agent sign-in."),
        ),
    };
    Delta::Finish { result, message }
}

pub(super) async fn run(
    connection: ConnectionTo<Agent>,
    session: SessionId,
    inbox: &Mutex<Inbox>,
    publish: &Publish,
    mut actions: mpsc::Receiver<Action>,
) -> Result<(), agent_client_protocol::Error> {
    loop {
        let action = tokio::select! {
            _ = connection.incoming_closed() => return Ok(()),
            action = actions.recv() => match action { Some(action) => action, None => return Ok(()) },
        };
        if matches!(action, Action::Close) {
            return Ok(());
        }
        if let Action::Configure {
            config_id,
            value,
            reply,
        } = action
        {
            let request =
                SetSessionConfigOptionRequest::new(session.clone(), config_id, value.as_str());
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(15),
                connection.send_request(request).block_task(),
            )
            .await;
            let _ = reply.send(match result {
                Ok(Ok(response)) => Ok(response.config_options),
                Ok(Err(_)) => Err("Agent rejected the configuration change."),
                Err(_) => Err("Configuration change timed out."),
            });
            continue;
        }
        let Action::Prompt {
            turn,
            text,
            accepted,
        } = action
        else {
            continue;
        };
        {
            let mut inbox = inbox.lock().unwrap();
            inbox.active = Some(turn);
            inbox.stopping = false;
            inbox.finished.clear();
            inbox.has_prompted = true;
        }
        let _ = accepted.send(true);
        let response = connection
            .send_request(PromptRequest::new(
                session.clone(),
                vec![ContentBlock::Text(TextContent::new(text))],
            ))
            .block_task();
        tokio::pin!(response);
        let mut stopping = false;
        let warning = tokio::time::sleep(std::time::Duration::ZERO);
        tokio::pin!(warning);
        let mut warned = false;
        let outcome = loop {
            tokio::select! {
                biased;
                _ = connection.incoming_closed() => return Ok(()),
                response = &mut response => break response,
                _ = &mut warning, if stopping && !warned => {
                    warned = true;
                    publish(Event::Turn { turn, event: Delta::Notice { message: "Still waiting for the agent to stop. You can close this tab to disconnect." } });
                }
                action = actions.recv() => match action {
                    Some(Action::Choose { key, option, accepted }) => {
                        let _ = accepted.send(inbox.lock().unwrap().choose(key, option, publish));
                    }
                    Some(Action::Close) => {
                        if !stopping { let _ = connection.send_notification(CancelNotification::new(session.clone())); }
                        inbox.lock().unwrap().expire(None, publish);
                        return Ok(());
                    }
                    Some(Action::Cancel { turn: target }) if target == turn && !stopping => {
                        if connection.send_notification(CancelNotification::new(session.clone())).is_err() {
                            publish(Event::Turn { turn, event: Delta::Notice { message: "Could not send the stop request. Disconnecting." } });
                            return Ok(());
                        }
                        let mut state = inbox.lock().unwrap();
                        state.stopping = true;
                        state.expire(None, publish);
                        stopping = true;
                        warning.as_mut().reset(tokio::time::Instant::now() + std::time::Duration::from_secs(10));
                    }
                    Some(Action::Prompt { accepted, .. }) => { let _ = accepted.send(false); }
                    Some(_) => (),
                    None => return Ok(()),
                }
            }
        };
        if connection.is_incoming_closed() {
            return Ok(());
        }
        let mut state = inbox.lock().unwrap();
        state.expire(None, publish);
        state.active = None;
        publish(Event::Turn {
            turn,
            event: finish(outcome.ok().map(|value| value.stop_reason), stopping),
        });
    }
}
