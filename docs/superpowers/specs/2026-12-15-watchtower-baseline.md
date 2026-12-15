# MyGist /api/watchtower baseline — 2026-12-15 (UTC)

Taken from production `https://mygist.thuradev.qzz.io/api/watchtower` using the owner signed-in browser session, after MYGIST-11 and MYGIST-1 were merged/deployed (instance commit `593f193b83dd06225181377ae2f2831d6eef6d0a`, app v0.4.5). Baseline for MYGIST-2 per `docs/superpowers/specs/2026-12-11-tool-triggering-review.md` Finding 3.

## `tools/call` rows (client / tool: calls, first_seen, last_seen)

| Client | Tool | Calls | First seen | Last seen |
|---|---|---:|---|---|
| antigravity-client v1.0.0 | get_context | 7 | 2026-11-25 | 2026-12-06 |
| antigravity-client v1.0.0 | get_entity | 4 | 2026-11-25 | 2026-12-04 |
| antigravity-client v1.0.0 | get_schema | 4 | 2026-11-25 | 2026-12-04 |
| antigravity-client v1.0.0 | persona_modify | 1 | 2026-11-25 | 2026-11-25 |
| antigravity-client v1.0.0 | propose_update | 1 | 2026-12-04 | 2026-12-04 |
| antigravity-client v1.0.0 | search_context | 6 | 2026-12-04 | 2026-12-06 |
| claude-code 2.1.232 | get_context | 2 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | get_context | 1 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | get_entity | 1 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | get_schema | 2 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | persona_modify | 1 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | propose_update | 2 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | search_context | 3 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.234 | get_context | 1 | 2026-08-19 | 2026-08-19 |
| claude-code 2.1.234 | get_entity | 1 | 2026-08-18 | 2026-08-18 |
| claude-code 2.1.234 | propose_update | 1 | 2026-08-18 | 2026-08-18 |
| claude-code 2.1.234 | search_context | 4 | 2026-08-18 | 2026-08-19 |
| claude-code 2.1.238 | get_schema | 3 | 2026-08-21 | 2026-08-21 |
| claude-code 2.1.238 | persona_batch | 2 | 2026-08-21 | 2026-08-21 |
| claude-code 2.1.238 | search_context | 2 | 2026-08-21 | 2026-08-21 |
| claude-code 2.1.241 | get_context | 1 | 2026-08-23 | 2026-08-23 |
| claude-code 2.1.241 | propose_update | 4 | 2026-08-23 | 2026-08-23 |
| claude-code 2.1.245 | get_context | 1 | 2026-08-25 | 2026-08-25 |
| claude-code 2.1.245 | get_entity | 1 | 2026-08-25 | 2026-08-25 |
| claude-code 2.1.245 | propose_update | 5 | 2026-08-25 | 2026-08-25 |
| claude-code 2.1.245 | search_context | 4 | 2026-08-25 | 2026-08-26 |
| claude-code 2.1.250 | get_context | 1 | 2026-08-28 | 2026-08-28 |
| claude-code 2.1.251 | get_context | 1 | 2026-08-29 | 2026-08-29 |
| claude-code 2.1.251 | get_raw | 2 | 2026-08-29 | 2026-08-29 |
| claude-code 2.1.251 | get_schema | 2 | 2026-08-29 | 2026-08-30 |
| claude-code 2.1.251 | persona_modify | 3 | 2026-08-29 | 2026-08-30 |
| claude-code 2.1.251 | propose_update | 1 | 2026-08-29 | 2026-08-29 |
| claude-code 2.1.251 | search_context | 1 | 2026-08-30 | 2026-08-30 |
| claude-code 2.1.261 | propose_update | 3 | 2026-09-04 | 2026-09-04 |
| claude-code 2.1.261 | search_context | 1 | 2026-09-04 | 2026-09-04 |
| claude-code 2.1.281 | get_context | 1 | 2026-09-24 | 2026-09-24 |
| claude-code 2.1.281 | whoami | 1 | 2026-09-24 | 2026-09-24 |
| claude-code 2.1.287 | get_context | 5 | 2026-10-02 | 2026-10-03 |
| claude-code 2.1.287 | get_entity | 3 | 2026-10-03 | 2026-10-03 |
| claude-code 2.1.287 | propose_update | 4 | 2026-10-02 | 2026-10-03 |
| claude-code 2.1.287 | search_context | 2 | 2026-10-02 | 2026-10-03 |
| claude-code 2.1.287 | whoami | 1 | 2026-10-02 | 2026-10-02 |
| luca-cli 1.0 | whoami | 1 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | get_context | 2 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | get_entity | 1 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | get_schema | 1 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | persona_modify | 2 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | whoami | 1 | 2026-12-06 | 2026-12-06 |
| mcp 0.1.0 | get_context | 76 | 2026-08-16 | 2026-11-10 |
| mcp 0.1.0 | get_entity | 11 | 2026-08-18 | 2026-10-02 |
| mcp 0.1.0 | get_raw | 1 | 2026-09-26 | 2026-09-26 |
| mcp 0.1.0 | get_schema | 15 | 2026-08-18 | 2026-10-05 |
| mcp 0.1.0 | persona_modify | 14 | 2026-08-18 | 2026-10-02 |
| mcp 0.1.0 | propose_update | 12 | 2026-09-02 | 2026-10-05 |
| mcp 0.1.0 | search_context | 19 | 2026-08-19 | 2026-10-28 |
| mcp 0.1.0 | whoami | 4 | 2026-09-19 | 2026-10-02 |
| omp-coding-agent 1.0.0 | get_context | 2 | 2026-10-24 | 2026-11-08 |
| omp-coding-agent 1.0.0 | search_context | 2 | 2026-11-08 | 2026-11-08 |
| opencode 1.18.23 | get_context | 2 | 2026-08-28 | 2026-09-20 |
| opencode 1.18.23 | get_entity | 1 | 2026-08-28 | 2026-08-28 |
| opencode 1.18.23 | search_context | 2 | 2026-08-28 | 2026-08-28 |
| opencode 1.18.23 | whoami | 1 | 2026-08-28 | 2026-08-28 |
| opencode 2.4.5 | get_context | 8 | 2026-12-06 | 2026-12-15 |
| opencode 2.4.5 | get_entity | 1 | 2026-12-11 | 2026-12-11 |
| opencode 2.4.5 | get_schema | 4 | 2026-12-09 | 2026-12-10 |
| opencode 2.4.5 | propose_update | 2 | 2026-12-09 | 2026-12-10 |
| opencode 2.4.5 | search_context | 1 | 2026-12-11 | 2026-12-11 |
| raycast 0.71.5.0 | get_context | 2 | 2026-08-16 | 2026-08-16 |
| raycast 0.71.5.0 | get_raw | 2 | 2026-08-16 | 2026-08-16 |
| raycast 0.71.5.0 | get_schema | 1 | 2026-08-16 | 2026-08-16 |
| raycast 0.71.5.0 | propose_update | 1 | 2026-08-16 | 2026-08-16 |
| raycast 0.71.5.0 | search_context | 1 | 2026-08-16 | 2026-08-16 |

## `initialize` rows for the same clients

| Client | Calls | First seen | Last seen |
|---|---:|---|---|
| antigravity-client v1.0.0 | 44 | 2026-10-24 | 2026-12-07 |
| claude-code 2.1.232 | 1 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.233 | 5 | 2026-08-16 | 2026-08-16 |
| claude-code 2.1.234 | 2 | 2026-08-18 | 2026-08-19 |
| claude-code 2.1.238 | 1 | 2026-08-21 | 2026-08-21 |
| claude-code 2.1.241 | 5 | 2026-08-23 | 2026-08-24 |
| claude-code 2.1.245 | 5 | 2026-08-25 | 2026-08-26 |
| claude-code 2.1.250 | 5 | 2026-08-28 | 2026-08-28 |
| claude-code 2.1.251 | 35 | 2026-08-29 | 2026-09-03 |
| claude-code 2.1.261 | 15 | 2026-09-04 | 2026-09-11 |
| claude-code 2.1.281 | 2 | 2026-09-24 | 2026-09-24 |
| claude-code 2.1.287 | 3 | 2026-10-02 | 2026-10-03 |
| luca-cli 1.0 | 1 | 2026-12-06 | 2026-12-06 |
| luca-mygist-client 1.0 | 7 | 2026-12-06 | 2026-12-06 |
| mcp 0.1.0 | 700 | 2026-08-16 | 2026-11-24 |
| omp-coding-agent 1.0.0 | 3 | 2026-10-24 | 2026-11-08 |
| opencode 1.18.23 | 13 | 2026-08-28 | 2026-09-20 |
| opencode 2.4.5 | 90 | 2026-12-06 | 2026-12-15 |
| raycast 0.71.5.0 | 1 | 2026-08-16 | 2026-08-16 |

Full raw activity rows returned: 241 (all methods). Recorded 2026-12-15.
