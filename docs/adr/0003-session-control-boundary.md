# Separate session control from agent implementations

Cap uses the same session controller and UI for real and simulated agents. The seam is at the session boundary, where an implementation accepts user actions and produces session events.

This lets us exercise real product interactions with repeatable scenarios, without maintaining a separate demo UI or simulating the ACP wire protocol. Protocol behavior is tested independently with a Rust test peer.
