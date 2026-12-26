use super::*;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, duplex, split};

#[test]
fn sets_cwd_and_child_only_proxy_overrides() {
    let dir = tempfile::tempdir().unwrap();
    let exe = Path::new("agy");
    let original = env::var_os("HTTPS_PROXY");
    let proxy = url::Url::parse("http://127.0.0.1:7897").unwrap();
    let cmd = command(exe, dir.path(), Some(&proxy));
    let cmd = cmd.as_std();
    assert_eq!(cmd.get_current_dir(), Some(dir.path()));
    assert_eq!(cmd.get_args().collect::<Vec<_>>(), ["acp"]);
    let vars: HashMap<_, _> = cmd
        .get_envs()
        .map(|(key, value)| {
            (
                key.to_str().unwrap().to_lowercase(),
                value.unwrap().to_str().unwrap(),
            )
        })
        .collect();
    for key in ["http_proxy", "https_proxy"] {
        assert_eq!(vars[key], proxy.as_str());
    }
    for local in ["localhost", "127.0.0.1", "::1"] {
        assert!(vars["no_proxy"].split(',').any(|value| value == local));
    }
    assert_eq!(env::var_os("HTTPS_PROXY"), original);
    assert_eq!(
        command(exe, dir.path(), None).as_std().get_envs().count(),
        0
    );
}

struct Peer {
    actions: mpsc::Sender<Action>,
    events: mpsc::UnboundedReceiver<Event>,
    lines: tokio::io::Lines<BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>>,
    writer: tokio::io::WriteHalf<tokio::io::DuplexStream>,
}

impl Peer {
    async fn send(&mut self, message: Value) {
        self.writer
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
    }

    async fn read(&mut self) -> Value {
        serde_json::from_str(&self.lines.next_line().await.unwrap().unwrap()).unwrap()
    }

    fn connect(slot: Arc<history::Slot>) -> Self {
        let (client, peer) = duplex(16384);
        let (read, write) = split(client);
        let transport = ByteStreams::new(write.compat_write(), read.compat());
        let (tx, events) = mpsc::unbounded_channel();
        let (actions, receiver) = mpsc::channel(4);
        tokio::spawn(protocol(
            transport,
            env::temp_dir(),
            Arc::new(move |event| {
                let _ = tx.send(event);
            }),
            receiver,
            slot,
        ));
        let (reader, writer) = split(peer);
        Self {
            actions,
            events,
            lines: BufReader::new(reader).lines(),
            writer,
        }
    }

    async fn running() -> Self {
        let mut peer = Self::connect(Arc::default());
        for result in [
            json!({"protocolVersion":1,"agentCapabilities":{}}),
            json!({"sessionId":"same"}),
        ] {
            let request = peer.read().await;
            peer.send(json!({"jsonrpc":"2.0","id":request["id"],"result":result}))
                .await;
        }
        assert_eq!(peer.events.recv().await, Some(Event::Creating));
        assert_eq!(
            peer.events.recv().await,
            Some(Event::Ready { id: "same".into() })
        );
        let (accepted, ack) = oneshot::channel();
        peer.actions
            .send(Action::Prompt {
                turn: 0,
                text: "Test".into(),
                accepted,
            })
            .await
            .unwrap();
        assert!(ack.await.unwrap());
        assert_eq!(peer.read().await["method"], "session/prompt");
        peer
    }

    async fn ask(&mut self, id: u32) {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":"session/request_permission","params":{"sessionId":"same","toolCall":{"toolCallId":"tool","title":"Read"},"options":[{"optionId":"deny","name":"Reject","kind":"reject_once"}]}})).await;
    }

    async fn key(&mut self) -> u64 {
        let Some(Event::Turn {
            event: Delta::Permission { key, .. },
            ..
        }) = self.events.recv().await
        else {
            panic!("Missing approval")
        };
        key
    }

    async fn deny(&self, key: u64) -> bool {
        let (accepted, result) = oneshot::channel();
        self.actions
            .send(Action::Choose {
                key,
                option: "deny".into(),
                accepted,
            })
            .await
            .unwrap();
        result.await.unwrap()
    }

    async fn cancelled(&mut self, key: u64, id: u32) {
        let reply = self.read().await;
        assert_eq!(reply["id"], id);
        assert_eq!(reply["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(
            self.events.recv().await,
            Some(Event::Turn {
                turn: 0,
                event: Delta::Resolved { key, option: None }
            })
        );
    }
}

#[tokio::test]
async fn exchanges_config_options_and_handles_updates() {
    let mut peer = Peer::connect(Arc::default());
    let options = json!([{"id":"engine","category":"model","name":"Engine","type":"select","currentValue":"a","options":[{"value":"a","name":"Alpha"},{"value":"b","name":"Beta"}]}]);
    for result in [
        json!({"protocolVersion":1,"agentCapabilities":{}}),
        json!({"sessionId":"s","configOptions":options}),
    ] {
        let request = peer.read().await;
        peer.send(json!({"jsonrpc":"2.0","id":request["id"],"result":result}))
            .await;
    }
    assert_eq!(peer.events.recv().await, Some(Event::Creating));
    assert!(
        matches!(peer.events.recv().await, Some(Event::Options { options }) if options.len() == 1)
    );
    assert!(matches!(
        peer.events.recv().await,
        Some(Event::Ready { .. })
    ));
    let (reply, result) = oneshot::channel();
    peer.actions
        .send(Action::Configure {
            config_id: "engine".into(),
            value: "b".into(),
            reply,
        })
        .await
        .unwrap();
    let request = peer.read().await;
    assert_eq!(request["method"], "session/set_config_option");
    assert_eq!(
        request["params"],
        json!({"sessionId":"s","configId":"engine","value":"b"})
    );
    let mut updated = options;
    updated[0]["currentValue"] = json!("b");
    peer.send(json!({"jsonrpc":"2.0","id":request["id"],"result":{"configOptions":updated}}))
        .await;
    let confirmed = result.await.unwrap().unwrap();
    assert_eq!(
        serde_json::to_value(&confirmed).unwrap()[0]["currentValue"],
        "b"
    );
    peer.send(json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"config_option_update","configOptions":updated}}})).await;
    assert_eq!(
        peer.events.recv().await,
        Some(Event::Options { options: confirmed })
    );
    let (reply, result) = oneshot::channel();
    peer.actions
        .send(Action::Configure {
            config_id: "engine".into(),
            value: "unavailable".into(),
            reply,
        })
        .await
        .unwrap();
    let request = peer.read().await;
    peer.send(
        json!({"jsonrpc":"2.0","id":request["id"],"error":{"code":-32602,"message":"unavailable"}}),
    )
    .await;
    assert!(result.await.unwrap().is_err());
    let (accepted, ack) = oneshot::channel();
    peer.actions
        .send(Action::Prompt {
            turn: 0,
            text: "Continue".into(),
            accepted,
        })
        .await
        .unwrap();
    assert!(ack.await.unwrap());
    assert_eq!(peer.read().await["method"], "session/prompt");
}

#[tokio::test(start_paused = true)]
async fn missing_cancel_acknowledgement_does_not_unlock_the_next_prompt() {
    timeout(Duration::from_secs(20), async {
        let mut peer = Peer::running().await;
        peer.actions.send(Action::Cancel { turn: 0 }).await.unwrap();
        assert_eq!(peer.read().await["method"], "session/cancel");
        tokio::time::advance(Duration::from_secs(11)).await;
        assert!(matches!(
            peer.events.recv().await,
            Some(Event::Turn {
                event: Delta::Notice { .. },
                ..
            })
        ));
        let (accepted, ack) = oneshot::channel();
        peer.actions
            .send(Action::Prompt {
                turn: 1,
                text: "Busy".into(),
                accepted,
            })
            .await
            .unwrap();
        assert!(!ack.await.unwrap());
        peer.ask(65).await;
        assert_eq!(
            peer.read().await["result"]["outcome"]["outcome"],
            "cancelled"
        );
        peer.writer.shutdown().await.unwrap();
        assert!(matches!(
            peer.events.recv().await,
            Some(Event::Failed { .. })
        ));
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn withdraws_a_permission_without_ending_the_turn() {
    timeout(Duration::from_secs(3), async {
        let mut peer = Peer::running().await;
        peer.ask(71).await;
        let key = peer.key().await;
        peer.send(json!({"jsonrpc":"2.0","method":"$/cancel_request","params":{"requestId":71}}))
            .await;
        peer.cancelled(key, 71).await;
        assert!(!peer.deny(key).await);
        peer.ask(72).await;
        let next = peer.key().await;
        assert!(peer.deny(next).await);
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn isolates_identical_ids_and_expires_replaced_and_finished_requests() {
    timeout(Duration::from_secs(3), async {
        let (mut a, mut b) = tokio::join!(Peer::running(), Peer::running());
        a.ask(41).await;
        b.ask(41).await;
        let (old, other) = tokio::join!(a.key(), b.key());
        assert!(!a.deny(other).await);
        assert!(b.deny(other).await);
        assert_eq!(b.read().await["result"]["outcome"]["optionId"], "deny");
        a.ask(42).await;
        a.cancelled(old, 41).await;
        let new = a.key().await;
        assert!(!a.deny(old).await);
        a.send(json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"same","update":{"sessionUpdate":"tool_call_update","toolCallId":"tool","status":"failed"}}})).await;
        a.cancelled(new, 42).await;
        assert!(!a.deny(new).await);
        assert!(matches!(a.events.recv().await, Some(Event::Turn { event: Delta::Update { .. }, .. })));
        drop(b);
        a.send(json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"same","update":{"sessionUpdate":"session_info_update","title":"Review"}}})).await;
        assert_eq!(a.events.recv().await, Some(Event::Title { title: "Review".into() }));
    }).await.unwrap();
}

#[tokio::test]
async fn lists_scoped_sessions_retries_and_continues_on_the_same_connection() {
    timeout(Duration::from_secs(4), async {
        let registry = history::Registry::default();
        let other = history::Slot::new(registry.clone(), false);
        let id: SessionId = "old".into();
        let mut peer = Peer::connect(Arc::new(history::Slot::new(registry.clone(), true)));
        let init = peer.read().await;
        peer.send(json!({"jsonrpc":"2.0","id":init["id"],"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true,"sessionCapabilities":{"list":{}}}}})).await;
        let cwd = env::temp_dir();
        let list = peer.read().await;
        assert_eq!(list["method"], "session/list");
        assert_eq!(list["params"]["cwd"], json!(cwd));
        peer.send(json!({"jsonrpc":"2.0","id":list["id"],"result":{"sessions":[{"sessionId":"elsewhere","cwd":cwd.join("other")}],"nextCursor":"next"}})).await;
        let more = peer.read().await;
        assert_eq!(more["params"]["cursor"], "next");
        peer.send(json!({"jsonrpc":"2.0","id":more["id"],"result":{"sessions":[{"sessionId":"old","cwd":cwd,"title":"Old"}]}})).await;
        assert!(matches!(peer.events.recv().await, Some(Event::Sessions { entries }) if entries.len() == 1));
        assert!(other.claim(&id));
        peer.actions.send(Action::Load(id.clone())).await.unwrap();
        assert!(matches!(peer.events.recv().await, Some(Event::LoadFailed { .. })));
        drop(other);
        for attempt in 0..2 {
            peer.actions.send(Action::Load(id.clone())).await.unwrap();
            let load = peer.read().await;
            assert_eq!(load["method"], "session/load");
            assert_eq!(load["params"]["sessionId"], "old");
            assert!(!history::Slot::new(registry.clone(), true).claim(&id));
            for kind in ["user_message_chunk", "agent_message_chunk"] {
                peer.send(json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"old","update":{"sessionUpdate":kind,"content":{"type":"text","text":"test"}}}})).await;
            }
            if attempt == 0 {
                peer.send(json!({"jsonrpc":"2.0","id":load["id"],"error":{"code":-32603,"message":"failed"}})).await;
                assert!(matches!(peer.events.recv().await, Some(Event::LoadFailed { .. })));
            } else {
                peer.send(json!({"jsonrpc":"2.0","id":load["id"],"result":{"configOptions":[{
                    "category":"model","id":"engine","type":"select","name":"Engine","currentValue":"b",
                    "options":[{"value":"b","name":"Beta"}]
                }]}})).await;
                assert!(matches!(peer.events.recv().await, Some(Event::Options { options }) if options.len() == 1));
            }
        }
        assert!(matches!(peer.events.recv().await, Some(Event::History { items }) if matches!(items.as_slice(), [history::Item::User {..}, history::Item::Agent {..}])));
        assert_eq!(peer.events.recv().await, Some(Event::Ready { id }));
        let (accepted, ack) = oneshot::channel();
        peer.actions.send(Action::Prompt { turn: 1, text: "Continue".into(), accepted }).await.unwrap();
        assert!(ack.await.unwrap());
        let prompt = peer.read().await;
        assert_eq!(prompt["method"], "session/prompt");
        assert_eq!(prompt["params"]["sessionId"], "old");
        peer.actions.send(Action::Cancel { turn: 1 }).await.unwrap();
        assert_eq!(peer.read().await["method"], "session/cancel");
    }).await.unwrap();
}

#[tokio::test]
async fn handles_immediate_updates_permissions_and_repeated_prompts() {
    let (client, peer) = duplex(16384);
    let (read, write) = split(client);
    let transport = ByteStreams::new(write.compat_write(), read.compat());
    let dir = tempfile::tempdir().unwrap();
    let (tx, mut events) = tokio::sync::mpsc::unbounded_channel();
    let (actions, receiver) = mpsc::channel(4);
    let driver = tokio::spawn(protocol(
        transport,
        dir.path().into(),
        Arc::new(move |event| {
            let _ = tx.send(event);
        }),
        receiver,
        Arc::default(),
    ));
    timeout(Duration::from_secs(3), async {
        let (reader, mut writer) = split(peer);
        let mut lines = BufReader::new(reader).lines();
        let mut next = async || -> Value { serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap() };
        let init = next().await;
        assert_eq!(init["method"], "initialize");
        assert_eq!(init["params"]["protocolVersion"], 1);
        let response = json!({"jsonrpc":"2.0","id":init["id"],"result":{"protocolVersion":1,"agentCapabilities":{}}});
        writer.write_all(format!("{response}\n").as_bytes()).await.unwrap();
        let new = next().await;
        assert_eq!(new["method"], "session/new");
        assert_eq!(new["params"]["cwd"], json!(dir.path()));
        let response = json!({"jsonrpc":"2.0","id":new["id"],"result":{"sessionId":"test"}});
        let update = |id| json!({"jsonrpc":"2.0","method":"session/update","params":{"sessionId":id,"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hello"}}}});
        let request = json!({"jsonrpc":"2.0","id":"permission","method":"session/request_permission","params":{"sessionId":"test","toolCall":{"toolCallId":"a"},"options":[{"optionId":"ok","name":"Allow","kind":"allow_once"}]}});
        writer.write_all(format!("{response}\n{}\n{}\n{request}\n", update("other"), update("test")).as_bytes()).await.unwrap();
        let reply = next().await;
        assert_eq!(reply["id"], "permission");
        assert_eq!(reply["result"]["outcome"]["outcome"], "cancelled");
        assert_eq!(events.recv().await.unwrap(), Event::Creating);
        let mut received = Vec::new();
        for _ in 0..3 { received.push(events.recv().await.unwrap()); }
        assert!(received.contains(&Event::PermissionCancelled));
        received.retain(|event| *event != Event::PermissionCancelled);
        assert_eq!(received, [Event::Ready { id: "test".into() }, Event::Text { text: "hello".into() }]);
        for turn in 0..4 {
            let (accepted, ack) = oneshot::channel();
            actions.send(Action::Prompt { turn, text: format!("Question {turn}"), accepted }).await.unwrap();
            assert!(ack.await.unwrap());
            let prompt = next().await;
            assert_eq!(prompt["method"], "session/prompt");
            assert_eq!(prompt["params"]["sessionId"], "test");
            assert_eq!(prompt["params"]["prompt"][0]["text"], format!("Question {turn}"));
            let (accepted, ack) = oneshot::channel();
            actions.send(Action::Prompt { turn: 9, text: "Busy".into(), accepted }).await.unwrap();
            assert!(!ack.await.unwrap());
            let mut request = request.clone();
            request["params"]["options"].as_array_mut().unwrap().push(json!({"optionId":"no","name":"Deny","kind":"reject_once"}));
            writer.write_all(format!("{request}\n{}\n", update("test")).as_bytes()).await.unwrap();
            let Some(Event::Turn { event: Delta::Permission { key, .. }, .. }) = events.recv().await else { panic!("Missing permission"); };
            assert_eq!(events.recv().await.unwrap(), Event::Turn { turn, event: Delta::Text { text:"hello".into(), message_id:None } });
            let choose = async |option: &str| {
                let (accepted, result) = oneshot::channel();
                actions.send(Action::Choose { key, option: option.into(), accepted }).await.unwrap();
                result.await.unwrap()
            };
            assert!(!choose("invalid").await);
            if turn != 0 {
                let choice = if turn == 1 { "no" } else { "ok" };
                assert!(choose(choice).await);
                assert!(!choose(choice).await);
                let reply = next().await;
                assert_eq!(reply["id"], "permission");
                assert_eq!(reply["result"]["outcome"], json!({"outcome":"selected","optionId":choice}));
                assert!(matches!(events.recv().await, Some(Event::Turn { event: Delta::Resolved { .. }, .. })));
            }
            if turn == 0 || turn == 1 {
                actions.send(Action::Cancel { turn }).await.unwrap();
                let cancel = next().await;
                assert_eq!(cancel["method"], "session/cancel");
                assert_eq!(cancel["params"]["sessionId"], "test");
                if turn == 0 {
                    assert_eq!(next().await["result"]["outcome"]["outcome"], "cancelled");
                    assert!(!choose("ok").await);
                    assert!(matches!(events.recv().await, Some(Event::Turn { event: Delta::Resolved { .. }, .. })));
                }
                assert!(events.try_recv().is_err());
            }
            let reason = if turn == 0 { "cancelled" } else { "end_turn" };
            let result = if turn == 2 {
                json!({"jsonrpc":"2.0","id":prompt["id"],"error":{"code":-32603,"message":"sensitive data"}})
            } else {
                json!({"jsonrpc":"2.0","id":prompt["id"],"result":{"stopReason":reason}})
            };
            writer.write_all(format!("{}\n{result}\n",update("test")).as_bytes()).await.unwrap();
            assert_eq!(events.recv().await.unwrap(), Event::Turn { turn, event: Delta::Text { text:"hello".into(), message_id:None } });
            let Some(Event::Turn { turn: completed, event: Delta::Finish { result, message } }) = events.recv().await else {
                panic!("Expected a terminal prompt event");
            };
            assert_eq!(completed, turn);
            assert_eq!(result, ["stopped", "done", "failed", "done"][turn as usize]);
            assert_eq!(message.is_some(), turn == 2);
            assert!(!message.unwrap_or_default().contains("sensitive data"));
        }
        writer.shutdown().await.unwrap();
        driver.await.unwrap();
        assert!(matches!(events.recv().await, Some(Event::Failed { .. })));
        assert!(events.recv().await.is_none());
    }).await.unwrap();
}
