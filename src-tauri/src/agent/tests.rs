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
        assert_eq!(received, [Event::Ready, Event::Text { text: "hello".into() }]);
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
            if turn == 0 || turn == 1 {
                actions.send(Action::Cancel { turn }).await.unwrap();
                let cancel = next().await;
                assert_eq!(cancel["method"], "session/cancel");
                assert_eq!(cancel["params"]["sessionId"], "test");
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
