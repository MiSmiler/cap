# Rely on the agent for conversation history

Cap treats the agent as the source of truth for conversation history. It discovers and restores sessions through the agent rather than maintaining a separate persistent conversation store.

This allows Cap to open sessions created by other clients without having to reconcile independent copies of the same conversation.

## Consequences

- Closing a Tab releases its runtime resources without deleting the agent's conversation history.
- The availability and completeness of restored history depend on the agent.
- Offline browsing and full-text search would require additional local storage. Such storage would not necessarily become authoritative.
