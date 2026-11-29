# SHAKES — Audit and transformation plan

Status: **Phase 1 done · Phase 2 in progress** — last updated 2026-11-29.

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
| 1 | **No backup scheduler** — backups only run manually; no restore test; nothing off-server | High | Phase 6 |
| 2 | **No real dark mode** — no `.dark` tokens; scattered `dark:` classes follow the OS → mixed themes | Medium | Phase 2 (done in this iteration) |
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
| 2 | Design system (tokens, light/dark/system), logo & icons, split login, navigation by category, Ctrl+K palette | **In progress** |
| 3 | Drive: favourites, trash/restore, copy, tags, versions, access log, compact view | Pending |
| 4 | Documents: slash commands, block drag handles, TOC, autosave states, templates, export/import, databases | Pending |
| 5 | Deploy: projects, Git/ZIP, isolated builds, environments, domains/HTTPS, rollback, logs | **Blocked on decision 1.5** |
| 6 | Infrastructure & backups: server metrics, scoped Docker manager, scheduled/encrypted/off-site backups + restore tests | Pending (partly blocked on 1.5) |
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
