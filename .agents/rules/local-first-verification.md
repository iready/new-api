# Local-First Verification Rules

Working agreements for this checkout's local and remote environments. Rules use the same MUST / Do NOT wording as `AGENTS.md` and carry the same weight.

**Verify locally before touching a server:** Any change to runtime code, build scripts, deployment scripts, or data migration MUST be exercised against a local instance first, and that instance MUST start and serve successfully, before the change reaches any remote machine. A build that merely compiles is not verification.

- Local runtime: `quick_cmd svc restart new-api`, then confirm `http://127.0.0.1:3001/api/status` responds 200 and the changed behavior is observable.
- Local database: the running instance uses **`new_api_local`**. `ding` is an unrelated dining schema and MUST NOT be used as a source for new-api data.
- Deployment scripts: run the dump/migrate/upload steps against local paths or a throwaway local database first, and read the produced artifact (row counts, table names) before running them against a remote host. An import that "succeeds" while landing the wrong schema is a failure.
- Report the local evidence (endpoint response, row counts, log lines) when claiming a change works.

**Remote changes are a separate, later step:** Only after local verification passes may a remote deployment run. A remote failure MUST be diagnosed from the remote logs and fixed in the script, then re-verified locally before retrying.

**Remote deployments wait for an explicit go:** Compile locally whenever convenient, but a deploy to the LAN test server (or any remote host) MUST run only on the user's explicit instruction for that deployment — general approval of earlier deploys does not carry over, and "the fix is verified, pushing it too" is not authorization. State what is ready and wait. Local `svc restart` of the user's own instance is exempt; every machine the user does not directly watch is not.

**Rollback awareness:** Before changing a remote host, know what reverts it (for a new systemd unit or DNAT rule, the matching stop/disable task). Prefer additive, separately-named units over editing shared multi-rule configuration files.
