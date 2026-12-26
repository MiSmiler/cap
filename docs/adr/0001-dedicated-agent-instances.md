# Give each active session its own agent instance

Each active ACP session owns a dedicated agent process and connection, reused across turns. This keeps process failures local to a session and makes startup, shutdown, and resource ownership straightforward.

We accept higher startup latency and memory usage in exchange for simpler lifecycle management and fault isolation.

## Considered options

- **Shared agent process.** Multiple sessions can share a connection, substantially reducing startup time and memory usage. A single process failure would disrupt every session using it.
- **Shared entry process with per-session workers.** Antigravity supports this configuration, but the entry process remains a shared point of failure. Our measurements showed little startup benefit over independent instances.

## Evidence

In a Windows experiment with Antigravity 1.6.4, creating five sessions sequentially without sending prompts took:

- Dedicated instances: 17.59 s, 686 MiB.
- Shared default instance: 3.45 s, 157 MiB.
- Shared entry with per-session workers: 16.33 s, 777 MiB.

Memory figures represent process-tree private commit, not physical memory usage. These measurements describe this agent and workload, not ACP in general.
