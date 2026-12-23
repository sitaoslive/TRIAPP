# TRI direct connection + self-update (sandbox contract)

- Heartbeat: app -> API -> Muse mission queue; liveClaudeBridge=false until commissioned with readback.
- Updates: signed release channel design, checksum-pinned, in-app prompt, rollback = previous APK; Android requires user install consent / Play signing — silent install is impossible and never claimed.
- Telemetry: consent-required, privacy-minimized, secrets/personal fields dropped, 30d retention design.
- Remote config: fail-closed; risky flags cannot be enabled by config alone (exact owner approval + readback).
- Auto-fix: safe repairs automatic with before/after evidence; risky/spend/publish/send/delete/deploy exact approval.
- Limits: no phone control, no identity acceptance (owner only), push/ringing BT-08/BT-21 blocked, staging DB login uncertified, Samsung physical acceptance owner gate.
- Routes: GET /v1/jarvis/connection, GET /v1/jarvis/update-check, POST /v1/jarvis/telemetry, GET /v1/jarvis/autofix.
- State: sandbox-verified only, live-verified 0%, verified revenue USD 0, production NO-GO.
