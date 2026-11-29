# End-to-end tests

Run **on the server** (they mint a short-lived admin token inside the backend container and talk to
the API through the local Caddy, so nothing leaves the machine).

| Script | What it proves |
| --- | --- |
| `api-e2e.sh` | chunked uploads, integrity, ranges, permissions, active-content neutralisation, password links, folder link scope, API-flow sandbox/SSRF, trash/restore/purge, favourites, dashboard metrics |
| `deploy-e2e.sh` | static/Vite/Node deployments, HTTPS, failed builds keep the old version, rollback without rebuild, signed webhooks, network isolation and hardening of app containers, cleanup, hs/smr untouched |

`deploy-e2e.sh` expects `v1.zip`, `v2.zip`, `broken.zip` and `vite.zip` in `/tmp/deploy-e2e/`.

Last run (2026-11-29): `api-e2e.sh` 49/49, `deploy-e2e.sh` 35/35.
