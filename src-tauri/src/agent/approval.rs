use super::{Delta, Event, Inbox, Publish};
use agent_client_protocol::v1::{
    Responder,
    schema::{
        PermissionOption, RequestPermissionOutcome, RequestPermissionRequest,
        RequestPermissionResponse, SelectedPermissionOutcome,
    },
};
use std::sync::{
    Arc, Mutex, Weak,
    atomic::{AtomicU64, Ordering},
};
use tokio::sync::oneshot;

type Reply = Responder<RequestPermissionResponse>;
static NEXT: AtomicU64 = AtomicU64::new(1);

pub(super) struct Pending {
    tool: String,
    options: Vec<PermissionOption>,
    reply: Reply,
    _watch: oneshot::Sender<()>,
}

impl Inbox {
    pub(super) fn request(
        &mut self,
        owner: Weak<Mutex<Inbox>>,
        request: RequestPermissionRequest,
        reply: Reply,
        send: &Publish,
    ) -> agent_client_protocol::Result<()> {
        let tool = request.tool_call.tool_call_id.0.to_string();
        let changes = super::turn::fields(request.tool_call.fields);
        let valid = !matches!(changes.status, Some("done" | "failed"))
            && self.session.as_ref() == Some(&request.session_id)
            && !self.stopping
            && !self.finished.contains(&tool)
            && !request.options.is_empty();
        let Some(turn) = self.active.filter(|_| valid) else {
            if self.active.is_none()
                && self
                    .session
                    .as_ref()
                    .is_none_or(|id| id == &request.session_id)
            {
                send(Event::PermissionCancelled);
            }
            return reply.respond(RequestPermissionResponse::new(
                RequestPermissionOutcome::Cancelled,
            ));
        };
        self.expire(Some(&tool), send);
        let key = NEXT.fetch_add(1, Ordering::Relaxed);
        // A peer can withdraw a reverse request without ending the tool or turn.
        let cancellation = reply.cancellation();
        let (watch, done) = oneshot::channel();
        let notify = Arc::clone(send);
        tokio::spawn(async move {
            tokio::select! {
                _ = done => (),
                _ = cancellation.cancelled() => if let Some(owner) = owner.upgrade() {
                    owner.lock().unwrap().cancel_request(key, &notify);
                }
            }
        });
        self.approvals.insert(
            key,
            Pending {
                _watch: watch,
                tool: tool.clone(),
                options: request.options.clone(),
                reply,
            },
        );
        send(Event::Turn {
            turn,
            event: Delta::Permission {
                key,
                id: tool,
                changes,
                options: request.options,
            },
        });
        Ok(())
    }

    pub(super) fn choose(&mut self, key: u64, option: String, send: &Publish) -> bool {
        let Some(pending) = self.approvals.get(&key) else {
            return false;
        };
        if pending.reply.cancellation().is_cancelled() {
            self.cancel_request(key, send);
            return false;
        }
        let Some(choice) = pending
            .options
            .iter()
            .find(|item| item.option_id.0.as_ref() == option)
        else {
            return false;
        };
        let outcome = RequestPermissionOutcome::Selected(SelectedPermissionOutcome::new(
            choice.option_id.clone(),
        ));
        let pending = self.approvals.remove(&key).unwrap();
        let sent = pending
            .reply
            .respond(RequestPermissionResponse::new(outcome))
            .is_ok();
        self.resolved(key, sent.then_some(option), send);
        sent
    }

    pub(super) fn expire(&mut self, tool: Option<&str>, send: &Publish) {
        let keys: Vec<_> = self
            .approvals
            .iter()
            .filter(|(_, p)| tool.is_none_or(|id| id == p.tool))
            .map(|(&key, _)| key)
            .collect();
        for key in keys {
            self.cancel_request(key, send);
        }
    }

    fn cancel_request(&mut self, key: u64, send: &Publish) {
        if let Some(pending) = self.approvals.remove(&key) {
            let _ = pending.reply.respond(RequestPermissionResponse::new(
                RequestPermissionOutcome::Cancelled,
            ));
            self.resolved(key, None, send);
        }
    }

    fn resolved(&self, key: u64, option: Option<String>, send: &Publish) {
        if let Some(turn) = self.active {
            send(Event::Turn {
                turn,
                event: Delta::Resolved { key, option },
            });
        }
    }
}
