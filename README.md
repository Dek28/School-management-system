# School Management System

Multi-school, offline-capable School Management System. JavaScript only (React + Express + PostgreSQL/Prisma).
Design documents are in [`docs/`](docs/); start with `docs/HANDOVER.md`.

```
frontend/          React + Vite + Tailwind CSS (JSX)
backend/           Express REST API + Prisma
packages/shared/   Constants shared by both
infrastructure/    Local database init scripts
docs/              Requirements, architecture, design
```

## Prerequisites

Node.js ≥ 20 and npm ≥ 10, plus **either** Docker Desktop **or** a local PostgreSQL 16.

## Setup

```powershell
npm install

# 1. Local database (Docker option)
Copy-Item .env.example .env          # then edit POSTGRES_PASSWORD
npm run db:up

# 2. Backend
Copy-Item backend\.env.example backend\.env   # owner password in MIGRATION_DATABASE_URL, new random password for sms_app in DATABASE_URL, random JWT_ACCESS_SECRET
npm run db:setup -w backend          # migrate (owner) → create restricted sms_app role → seed two schools + invitations
npm run dev:backend                  # http://localhost:5000/api/v1/health

# Optional: real-database tests
Copy-Item backend\.env.test.example backend\.env.test   # point both URLs at sms_test

# 3. Frontend (second terminal)
Copy-Item frontend\.env.example frontend\.env
npm run dev:frontend                 # http://localhost:5173
```

The Docker database listens on `127.0.0.1:5433` (port 5433 avoids clashing with a locally installed
PostgreSQL on 5432). Use `127.0.0.1` rather than `localhost` in `DATABASE_URL`: on Windows `localhost`
tries IPv6 first and adds about 2 seconds to every new connection.

Without Docker, create two PostgreSQL databases (`sms_dev`, `sms_test`) and point `DATABASE_URL` at `sms_dev`.

Stop the API before `npm run build` on Windows: a running server locks Prisma's engine file.

## Scripts (run from the repository root)

| Command                | Purpose                                                     |
| ---------------------- | ----------------------------------------------------------- |
| `npm run lint`         | ESLint, all workspaces                                      |
| `npm test`             | Unit/integration tests, all workspaces                      |
| `npm run build`        | Frontend production build; backend Prisma client generation |
| `npm run format:check` | Prettier check                                              |

Database integration tests run only when `TEST_DATABASE_URL` points at the dedicated **test** database
(`postgresql://…/sms_test`); otherwise they are reported as skipped.

## Signing in (development)

There is no public sign-up. The seed "e-mails" an invitation to each school administrator; with
`MAIL_DRIVER=file` the message is written to `backend/tmp/mail/` (git-ignored). Open the newest file,
follow its `http://localhost:5173/accept-invitation#token=…` link, choose a password, then sign in.
A platform administrator is created when `SEED_PLATFORM_ADMIN_EMAIL` is set (see `backend/.env.example`).

After signing in you land on your role's dashboard. User manuals: [`docs/manuals/`](docs/manuals/README.md).

## Offline use and the installable app

The service worker is only registered in a production build, so test offline behaviour with the
preview server rather than `npm run dev:frontend`:

```powershell
npm run build --workspace frontend
npm run preview --workspace frontend -- --port 4173   # http://localhost:4173, proxies /api to :5000
```

Add `http://localhost:4173` to `CORS_ORIGINS` in `backend/.env` first (comma-separated). Sign in
once while the API runs: the device receives an offline grant (7 days by default,
`OFFLINE_GRANT_DAYS`). Then stop the API, or switch the browser offline in DevTools, and reload. The
app opens with the data saved on the device. **Offline and sync** in the menu shows the connection,
the grant, storage use, the changes waiting for the server, conflicts, and a "Test notes" box for
trying the synchronisation engine. Changes saved offline are sent automatically when the server is
reachable again (or with **Synchronise now**); edits that clash with a change made elsewhere are held
as conflicts for review, never overwritten. Browser storage is not a backup: only changes confirmed
by the server are safe.

## API health

- `GET /api/v1/health` – liveness (no database access)
- `GET /api/v1/health/ready` – readiness (200 only if PostgreSQL answers, else 503)
