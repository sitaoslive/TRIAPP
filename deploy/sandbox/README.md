# Isolated launch sandbox
Prerequisites: Docker with Compose v2, Node 22, Git checkout. Run from repository root.
- `npm run sandbox:up` creates a dedicated network and database with synthetic local credentials.
- `npm run sandbox:test` checks web, API, worker readiness and concurrent PostgreSQL reservations.
- `npm run sandbox:certify` builds and executes both steps; this is smoke certification, not production GO.
- `npm run sandbox:down` destroys only the fixed sandbox project and its database volume.
- Health checks and CI traffic run inside the isolated Docker network. Loopback-published web/API ports are best-effort for local inspection (some Docker internal bridges cannot route published ports); no external egress is enabled.
- No production env file, provider keys, mounted home directories or external runtime network. Docker builds download dependencies; running containers use an internal network.
- The auth.uid function is a sandbox shim for migrations, not the Supabase Auth server. Dedicated real Supabase, provider test-mode, authenticated browser, mobile and upstream Hermes commissioning remain independent gates.
