# SHAKES — Audit and transformation plan

Status: **Phases 1–2 done · Phase 3 and 6 partly done** — last updated 2026-11-29.

This document is the source of truth for the transformation. A module is only
marked *done* when its UI, API, persistence, permissions, error handling, tests
and responsive behaviour are verified (see §5).

---

## 1. Audit (Phase 1)

### 1.1 Runtime environment (core-01)

| Item | State |
| --- | --- |
| Host | Debian 13, 4 vCPU, 7.7 GB RAM, shared with webmake, headscale (hs), smr |
| Compose project | `cloudshakes` in `/opt/cloudshakes/app` (+ `docker-compose.override.yml`) |
| Containers | `cloud_frontend`, `cloud_backend` (healthy), `cloud_postgres` (healthy), `cloud_minio` — 0 restarts |
| Persistence | Postgres → `/opt/cloudshakes/data/pgdata`, MinIO → `/opt/cloudshakes/data/minio` (bind mounts) |
| Capacity | `/opt/cloudshakes/data` is a 40 GB ext4 loop disk (hard cap). MinIO bucket quota 40 GiB |
| Network | Own bridge `cloudshakes_cloud-network`; ports only on 127.0.0.1 (5010 API, 9090 web, 9100 S3) |
| Edge | Shared Caddy (`/etc/caddy/Caddyfile`) terminates TLS for cloud/api/s3.shakes.es |
| Health checks | backend ✓, postgres ✓ — **missing for frontend and minio** |
| Logs (24 h) | Backend: only expected rejections from security tests. Frontend: bot probes for Next.js server actions (harmless) |

Rules kept for every phase: never `docker compose down -v`, never remove volumes,
never touch webmake/hs/smr containers or their Caddy blocks.

### 1.2 Code base

* **Frontend:** Next.js 16 (App Router), React 19, Tailwind v4, framer-motion, TipTap 2, axios. ~25 pages.
* **Backend:** Express + Prisma 5 (Postgres 15) + MinIO, socket.io, isolated-vm (plugins & flows), argon2id, JWT cookies + CSRF.
* **Data model (40 models):** users/roles/permissions (RBAC), folders/files/links/shares, documents (+versions), spreadsheets,
  presentations, notes, calendar, chat (conversations/messages), api flows, plugins (+signing, licences, audit), backups, push.
* **APIs mounted:** auth, files (+uploads, shares), folders, links, search, notes, documents, calendar, chat, api-flows,
  custom (deployed flows), profile, activity, branding, cloud-settings, backups, roles, users, team invitations,
  notifications, plugins, sync.

### 1.3 What already works (verified)

Drive with chunked/resumable uploads, previews, sharing (password, expiry, embed, Open Graph), RBAC, 2FA (TOTP),
activity log, notes, documents (TipTap), calendar, chat with calls, API builder (sandboxed), plugins runtime,
manual backups (local / S3 / SSH strategies).

### 1.4 Gaps, risks and technical debt

| # | Finding | Severity | Plan |
| --- | --- | --- | --- |
| 1 | ~~No backup scheduler~~ — **fixed**: scheduled, encrypted, verified backups with weekly restore drill (§4.3). Off-server copy still needs an S3 destination configured by the owner | High | Phase 6 |
| 2 | ~~No real dark mode~~ — **fixed** in Phase 2 | Medium | Done |
| 3 | Session cookie scoped to `.shakes.es` (also sent to hs/smr) | Medium | Phase 10: host-only `token` cookie, domain-wide `csrf-token` only |
| 4 | 6 high npm advisories needing major bumps (adm-zip/extract-zip in plugin install, zod, minio transitive) | Medium | Phase 10 with tests |
| 5 | Frontend & MinIO have no health checks | Low | Phase 6 |
| 6 | Large files (FileBrowser ≈ 2 k lines, calendar ≈ 1.3 k) | Debt | Split progressively while touching them |
| 7 | i18n is partial (mixed ES/EN strings) | Debt | Fix module by module |
| 8 | Plugin runtime expects a Docker client (not mounted, so inert) | Info | Keep inert until Phase 5 worker exists |

### 1.5 Architectural risks for the big modules — **decisions needed**

1. **SHAKES Deploy / Docker Manager need container control on a shared host.**
   Giving any container the Docker socket is equivalent to root on core-01 (webmake, hs and smr included).
   *Proposal:* a separate `deploy-worker` service that talks to Docker **only through a filtering proxy**
   (allow-listed endpoints, only containers labelled `shakes.managed=true`), user code in containers with
   CPU/RAM/PID limits, no host mounts, own network, read-only root FS where possible.
   *Safer alternative:* run deployments on a dedicated VM/LXC.
2. **Domains & HTTPS** require editing the shared Caddy. *Proposal:* Caddy `import /etc/caddy/shakes.d/*.caddy`
   with one generated file per project, validated (`caddy validate`) before a graceful reload; never edit other blocks.
3. **Docker Manager scope**: only `cloudshakes`/`shakes.managed` containers are visible/controllable — never webmake/hs/smr.
4. **Capacity**: 40 GB is shared by Drive, Photos, Media, builds and backups. Builds/images live outside the loop disk
   (Docker root) → need quotas and pruning.
5. **CPU**: media transcoding and builds on 4 vCPU shared with production services → queue with concurrency 1 and `nice`.

---

## 2. Target architecture

Modular monolith + workers (no microservice sprawl):

```
frontend (Next.js)  ──►  api (Express, auth/RBAC, modules)  ──►  postgres, minio
                                   │  jobs (DB-backed queue)
                                   ▼
                     workers: thumbnails · media · backups · deploy (separate container, minimal rights)
```

Each backend module lives in `src/modules/<name>/{routes,service,validation,permissions,tests}`;
existing routes migrate there as they are touched.

---

## 3. Phases

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Audit, plan, risks | **Done** |
| 2 | Design system (tokens, light/dark/system), logo & icons, split login, navigation by category, Ctrl+K palette, dashboard | **Done** (passkeys and e-mail recovery pending: need WebAuthn backend / SMTP) |
| 3 | Drive: favourites, trash/restore, copy, tags, versions, access log, compact view | **Partly done**: trash (30-day retention, batch restore, purge), favourites, recent. Pending: versions, copy/duplicate, tags, link access log, compact view |
| 4 | Documents: slash commands, block moves, TOC, autosave states, templates, export/import (databases → later) | Done (v1) |
| 5 | Deploy: projects, Git/ZIP, isolated builds, environments, domains/HTTPS, rollback, logs | **Done (v1)** — see §4.4. Pending: request/latency/error metrics per project, image scanning, build cache |
| 6 | Infrastructure & backups: server metrics, scoped Docker manager, scheduled/encrypted/off-site backups + restore tests | **Partly done**: real host/disk/service metrics, backup engine (local + S3), verification, restore drills. Pending: Docker manager, alerts, health checks for web/MinIO, SSH destination |
| 7 | Projects, tasks, productivity relations | Pending |
| 8 | Photos (albums, EXIF, thumbnails, duplicates) & Media (libraries, streaming, resume) | Pending |
| 9 | Automations (trigger → conditions → actions, history, retries) — built on the sandboxed flow engine | Pending |
| 10 | Quality: tests, perf, migrations, docs, restore drills, dependency upgrades | Continuous |

---

## 4. Phase 2 — what is implemented

* Design tokens for light and dark (`globals.css`), `.dark` class variant, theme provider with **Light / Dark / System**,
  persisted in `localStorage`, applied before paint (no flash).
* New SHAKES mark (geometric, works at 16 px and in mono): `public/brand/*` — symbol, wordmark, white/black variants,
  favicon SVG, PWA icons.
* Split login: form panel + black brand panel with a random phrase (fixed for the visit), show/hide password,
  remember session, validation, loading and error states, existing 2FA flow kept. Mobile: compact black header.
* Sidebar grouped by category (only modules that exist), collapsible with persisted state.
* Global command palette (**Ctrl/⌘ + K**): navigation, files/folders/documents search, quick actions, settings.

Not yet in Phase 2: dashboard redesign (needs the infrastructure/deploy data sources — Phase 6), passkeys
(needs WebAuthn backend), password recovery by email (needs SMTP configuration).

---

## 5. Definition of done (per module)

UI works · API works · data persists · permissions enforced · errors handled · tests pass ·
responsive verified · documentation updated. Anything simulated must be labelled as such.

---

## 4.2 Phase 3 (partial) — Drive

* **Trash (soft delete):** `File`/`Folder.deletedAt`; the default Prisma client (`src/config/db.ts`) hides trashed rows from every
  read, so no route can list, share, search or download them. Deleting a folder trashes its subtree as one batch;
  restore brings the batch back (to the top level if the original parent no longer exists). Items are purged after
  `TRASH_RETENTION_DAYS` (30) or on demand; trashed files still count towards the quota until purged.
* **Favourites and Recent** collections; Drive tabs: My drive · Recent · Favourites · Trash.
* API: `/api/drive/{collection,star,trash,trash/restore,trash/item}`.

## 4.3 Phase 6 (partial) — Backups and metrics

* **Engine** (`src/services/backup/engine.ts`): snapshot = encrypted `pg_dump` (custom format) + encrypted manifest;
  objects mirrored incrementally and encrypted (AES-256-GCM, key `BACKUP_ENCRYPTION_KEY`, fingerprint shown in the UI).
* **Verification after every backup:** download, decrypt, SHA-256 compare, `pg_restore --list`, object presence, manifest auth.
* **Restore drill:** weekly (Sun 04:30) and on demand — restores into a temporary database and compares row counts with the manifest.
* **Retention:** keep N snapshots; objects no longer referenced by any retained snapshot are removed.
* **Destinations:** local (`/opt/cloudshakes/backups` on the host's main disk, outside the 40 GB data volume) and S3-compatible
  (AWS, B2, Wasabi, R2, MinIO). SSH is not implemented and is rejected by the API.
* **Known:** the container ships `pg_dump` 18 against Postgres 15; restores emit one ignorable `transaction_timeout` error.
  The restore drill confirms data integrity regardless.
* **Live config on core-01:** daily 03:00, keep 7, local destination. First snapshot verified and restore-tested on 2026-11-29.
* **Important for the owner:** copy `BACKUP_ENCRYPTION_KEY` from `/opt/cloudshakes/app/.env` somewhere safe outside the
  server, and add an S3 destination so a copy lives off-site.
* **Dashboard metrics** (`/api/system/overview`): host load/memory/uptime, statfs of data and backup volumes, measured
  health of API/Postgres/MinIO/web, storage by category and 30-day growth, last backup and restore-test state.

## 4.4 Phase 5 — SHAKES Deploy (v1)

**Architecture.** `deployer/` is a separate service and the **only** component with the Docker socket. It has no published
port, is reachable only from the backend on the internal network and authenticates with `DEPLOYER_TOKEN`. It exposes a fixed
set of operations (deploy, activate/rollback, stop, restart, delete, routes, logs, stats) and only touches containers labelled
`shakes.managed=true`. The API stores state and hands jobs to it; the deployer reports progress via `/api/deploy/internal/events`.

**Pipeline.** source (Git clone or ZIP, both inside sandbox containers) → install + build in a sandbox (`node:20-alpine`,
uid 1000, all capabilities dropped, no-new-privileges, 1 CPU / 1.5 GB / 512 PIDs, 15 min timeout) → start the new version on a
free `127.0.0.1` port → HTTP health check → write the Caddy site → retire the previous container. Any failure leaves the
previous version serving. The last 5 builds per project are kept for instant rollback.

**Runtimes.** `static` and `spa` (served by `caddy:2-alpine`, read-only) and `node` (`node:20-alpine`, read-only root fs,
writable app dir, tmpfs `/tmp`). Verified end to end: static HTML (ZIP), Vite SPA (ZIP, real `npm install`/`build`),
Node/Express (public Git). Astro, CRA and Next.js presets are labelled beta until exercised.

**Isolation.** Builds and apps run on `shakes-build` (172.30.0.0/24) and `shakes-run` (172.30.1.0/24).
`/usr/local/sbin/shakes-deploy-firewall.sh` (systemd `shakes-deploy-firewall.service`) drops any new connection from those
subnets to the host (INPUT) and to private ranges / other containers (DOCKER-USER); only the deployer (172.30.1.2) may open
connections into apps for health checks. Verified from inside a deployed container: host services (smr 4300, SSH), the SHAKES
backend and other Docker networks are unreachable; the internet is reachable.

**Domains & HTTPS.** Every project gets `<slug>.shakes.es` and `<slug>-preview.shakes.es` (wildcard DNS). Custom domains are
routed only after their A record is verified to point at `SERVER_PUBLIC_IP`. Generated sites live in `/etc/caddy/shakes.d/`
(imported by the main Caddyfile); `shakes-caddy-reload.path` validates and gracefully reloads Caddy on change, never touching
other blocks. Certificates are issued automatically by Caddy.

**Environments.** production and preview, each with its own encrypted variables, domains and active deployment.

**Git.** Push webhooks verified with HMAC-SHA256 (`X-Hub-Signature-256`, GitHub/Gitea compatible); private repos via an
encrypted token.

**Permissions.** Admins or the `deploy_apis` permission.

### Deploy v2 — backends

**Runtimes and versions.** Node.js 18/20/22 and Python 3.11/3.12/3.13 (`python:<v>-slim`, virtualenv in `.venv`, built
with the app dir mounted at `/app` exactly as at runtime). Presets: Node API, Node + Prisma, Next.js, FastAPI, Flask,
Django, generic Python, plus the static ones.

**Managed services.** PostgreSQL 16 and Redis 7 per project and environment. Each runs on a per-project Docker *internal*
network (`shakes-p-<id>-<env>`, 172.31.N.0/24): no published ports, no internet, no route to other projects; only that
project's app containers are attached (aliases `postgres`, `redis`). The host firewall also drops new connections from
172.31.0.0/16 to the host. Containers run unprivileged (postgres uid 70 / redis), read-only root fs, all capabilities
dropped, memory limits, data in named volumes. Generated passwords are stored encrypted, masked in build logs and injected
as `DATABASE_URL`, `PG*` and `REDIS_URL`. PostgreSQL backups: streamed `pg_dump -Fc` download. Deleting a service (or the
project) requires typing the project slug and removes its data volume.

**Release command.** Runs after the build and before the new version receives traffic, with the runtime image, the
service network and the app's variables (migrations: `prisma migrate deploy`, `manage.py migrate`…). If it fails the
previous version keeps serving. Not re-run on rollback.

**Persistent storage.** Optional `/data` volume per environment (owned by uid 1000, `DATA_DIR`), kept across deployments.

**Health checks.** Configurable path (must answer < 500 within 90 s).

**UI.** Project page with Overview (30-day deploy count, success rate, average duration, live CPU/memory/network
sparklines per environment), Deployments (filter, step timeline + coloured build log), Services (status, memory, disk,
connection details, logs, restart, backup, delete), Logs (live tail, filter, pause, wrap, download) and Settings
(sectioned: general, build, runtime, resources sliders, variables with `.env` import, domains, Git, danger zone).
New-project wizard grouped into Web / Backend with version, services and storage.

Tests: `tests/e2e/deploy-e2e.sh` now builds its archives from `tests/e2e/fixtures` and covers a Python + PostgreSQL +
Redis + `/data` backend (persistence across versions, dump, password masking, isolation of the database).

## 4.5 Phase 4 — Documents (v1)

**Editor.** TipTap with a slash menu (headings, lists, checklists, quotes, callouts, code, tables, images, dividers), a
selection bubble menu, image paste/drop upload to Drive, block moves (Alt+↑/↓) and duplicate (Mod+D). A `docBody()`
sanitizer ensures only a valid ProseMirror document reaches the editor.

**Page.** Icon, cover (gradient or uploaded image), title, tags, favorite; clickable outline; word count and reading time;
reading mode (Ctrl+Shift+E) and presentation mode (slides split at H1/H2 or dividers, keyboard navigation, fullscreen).
Side panel: outline, comments (resolve), suggestions (accept/reject), versions (save now, restore with confirmation) and
access (live presence, people with access, sharing by level).

**Autosave.** One request in flight at a time, the latest state always wins, explicit states (unsaved / saving / saved /
error + retry with backoff), Ctrl+S, warning before leaving with pending changes. Metadata-only changes do not resend the body.
Versions: automatic at most every 10 minutes of editing, plus "Save version" which captures the current state; restoring
first stores the current state as a version.

**Export / import.** PDF (print), Markdown, standalone HTML and JSON; Markdown import into a document or as a new document
(converted through the editor schema).

**List.** Templates (meeting notes, project plan, tech spec, runbook, journal), filters (all / favorites / mine / shared),
tag chips, search by title or `#tag`, recents, grid and list views, delete with confirmation. The API returns light
summaries (excerpt, word count, open comments) instead of full documents, without the former 30-item cut-off.

**Security fixes in this phase.** Client-sent `__acl/__comments/__suggestions` are ignored on create and update (an editor
could previously grant themselves access); realtime `doc:content` is relayed only from sockets that joined the room with
edit rights (previously any connected socket could push content into any document room) and no longer replays cached
state to late joiners; accepting/rejecting suggestions requires review level (was read).

**Known limits.** Realtime editing is last-writer-wins (no CRDT); simultaneous typing in the same document by two people
can overwrite each other. Images (and covers) the document owner embeds are viewable by the people the document is shared
with; images a collaborator embeds stay readable only to users with access to that collaborator's file. Databases/table views
inside documents are deferred.

Tests: `tests/e2e/docs-e2e.sh`.

## 4.6 Interface pass, Documents in Drive, site plugins

**No emoji.** UI, templates, callouts, device-authorization pages and server logs use line icons / plain text. Document
icons are `name:color` from a fixed set of line icons; callouts take a tone (info, success, warning, danger, idea) whose
icon is drawn in CSS. Deploy logs use `==>`, `[ok]`, `[error]` markers.

**Documents.** Text colour and highlight palettes, alignment (incl. justify), sub/superscript, clear formatting, a table
toolbar (rows, columns, header, merge/split, delete) and callout tones. Per-document settings: font (sans/serif/mono),
text size, page width, edit lock, cover position. 13 vector landscape covers (`/covers/*.svg`), gradients or an uploaded
image, with a larger picker and live preview. Duplicate, copy link, move to a Drive folder. The API now checks that a
document is only placed in a folder the user can write to (previously any folder id was accepted).

**SHAKES document format (.sdoc).** Versioned JSON (`format: "shakes-doc", version: 1`) with body, title, icon, built-in
cover, tags and settings; no comments/sharing/history. Export from the editor, list and Drive; import from Documents or
straight into a Drive folder (`POST /api/documents/import`).

**Drive.** Side panel with views, a lazy folder tree that follows the current folder, and storage usage; documents are
listed inside their folders as `.sdoc` items (open, move, duplicate, download, delete, right-click).

**Right-click menus** (shared `useContextMenu`): Drive files/folders/documents, Documents list, Deployments list, Photos,
Calendar days and events, sidebar items.

**Sidebar.** Per-user layout (this browser): pin items to a "Fijados" section, hide items, reorder sections and items by
drag and drop or from the item's context menu; reset to default.

**Photos.** Loads images from every folder (previously only the root, first 50), month groups, square or masonry
layout with density control, selection with bulk download / trash, keyboard and swipe lightbox with info panel.

**Calendar / modals.** Spanish throughout, scrollable filter row, compact month cells with dots on phones (tap opens
the day), context menus. The shared modal is a proper bottom sheet on phones (handle, safe area, dvh heights).

**Site plugins (Deploy).** When any injectable plugin is enabled, the deployer starts an *edge* container
(`node:20-alpine`, uid 1000, read-only, 96 MB) that owns the app's network namespace and published port; the app joins it
(`NetworkMode: container:<edge>`). The edge streams everything and inserts one tag into HTML responses:
`<script defer src="https://api.shakes.es/api/deploy/p/<project>.js">`. The loader is generated from the current
config (cached 30 s), so content changes are live; adding/removing the proxy needs a re-activation (one click, no
rebuild). A watchdog restarts the app if its edge restarted.
- *Analytics*: cookieless page views (`POST /api/deploy/collect/<project>`, text/plain beacon). Accepted only from the
  project's verified domains, bots filtered, 120/min per IP, query strings dropped, referrer reduced to its host,
  visitor = daily-rotating HMAC of IP + UA. Respects Do Not Track by default; 180-day retention. Report: views, unique
  visitors, series, top pages, referrers, devices, browsers, live visitors.
- *Announcement bar*: text/link rendered with `textContent`, 5 tones, top/bottom, dismissible.
- *Custom code*: owner snippets for `<head>` / end of `<body>`.
- *Uptime*: probe every 1/5/15 min through this server's own HTTPS edge (SNI = domain), latency, p95, incidents;
  30-day retention.

Tests: `docs-e2e.sh` (settings, folders, duplicate, .sdoc import) and `deploy-e2e.sh` section 1b (injection, loader,
analytics filtering, uptime, edge isolation).

## 4.7 Fixes after the first reboot + Word-style editor

**Deployer did not start after a reboot.** Docker restores containers in arbitrary order; an app's edge container took
172.30.1.2 (the deployer's fixed address on `shakes-run`) and the deployer failed with "Address already in use" (Docker
does not retry network errors), so every deployment failed with "Deployer unreachable". Besides the outage, the host
firewall trusts 172.30.1.2 to open connections into apps. Fix: `shakes-run` now reserves 172.30.1.0/25 — containers get
addresses from 172.30.1.128/25 only (`IPRange`), and the deployer warns at start if the range is missing.
`deploy/host/migrate-run-network.sh` recreates the network in place and reconnects the attached projects (applied on
core-01; seconds of downtime for one project).

**Transparent popovers/cards.** `bg-popover` and `bg-card` were used without matching theme tokens, so menus, the cover
picker, the page-style popover, context menus and many cards had no background. Both tokens now exist (light and dark).

**Word-style editor.** Ribbon with Inicio (format painter, font family, size in pt, grow/shrink, B/I/U/S, sub/sup,
font and highlight colour incl. custom, clear formatting, bullets/numbering/tasks, indent/outdent, alignment, line
spacing, style gallery, find), Insertar (page break, table grid picker, image, link, callout, quote, code, line, date,
symbols), Diseño (print/web layout, A4/Letter, orientation, Word margin presets, document font/size/width) and Revisar
(find & replace with case option, word count, comments, lock). Print layout shows a white sheet with real page size,
margins and page boundary lines; status bar with page count, words, characters and zoom (50–200 %). PDF export uses the
page setup (`@page`) and honours page breaks. New editor extensions: FontFamily, FontSize, LineHeight, Indent (Tab /
Shift+Tab outside lists and tables), PageBreak (Ctrl+Enter).
