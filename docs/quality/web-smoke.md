# Web HTTP smoke test

Use the production build and a disposable Supabase project with real Auth,
PostgREST, and the canonical Drizzle migrations. Run from the repository root
with Docker, Supabase CLI 2.118.0, and workspace dependencies installed.

```sh
node scripts/e2e/local-backend.mjs start
trap 'node scripts/e2e/local-backend.mjs stop' EXIT
node scripts/e2e/with-env.mjs npm run web:build
npm run smoke:web
```

On the shared VM, start and stop the Docker stack outside the host's
`heavy` wrapper. Use the wrapper for the finite build. When Docker
requires the host's noninteractive sudo access, set `E2E_SUPABASE_SUDO=1`
and `E2E_SUPABASE_BIN=/usr/bin/supabase` for stack start and stop.

The smoke test starts the built server on loopback and checks:

- Homepage, login, signup, and a bundled stylesheet.
- Anonymous redirects for protected workspace routes.
- MCP discovery preflight and rejection of unauthenticated cron and export requests.
- Signed-in Tasks rendering and expense exports isolated between two owners.

The smoke test checks the database's run marker before provisioning accounts.
It uses generated local credentials for setup and ordinary signed-in sessions
for assertions. Keep the ignored `.e2e-local/environment.json` private.
Stopping the stack removes the disposable data.

The `web` CI job runs this smoke test after the web tests and production build.
Browser interactions and hosted behavior require direct verification.
