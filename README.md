# Pipedream-lite

> **In transition.** This repo is becoming a multi-tenant automation platform for businesses anywhere. The plan is in [docs/BLUEPRINT.md](docs/BLUEPRINT.md). `apps/` still holds the original prototype described below; `packages/` holds the new foundation.
>
> **Do not open sign-ups to people you don’t trust.** Accounts keep each user’s pipelines private through the API, but any signed-in user can run JavaScript in the server, and that sandbox is not a security boundary. Set `SIGNUPS_ENABLED=false` once you have your own account.

A self-hosted, visual **webhook & automation pipeline builder**. Drag nodes onto a canvas, wire them together, deploy, and trigger your workflow with an HTTP request — with versioning, rollbacks, live execution logs, run history, and exportable standalone scripts.

[![The pipeline editor after a successful run](apps/web/public/docs/editor-run.webp)](apps/web/public/docs/demo.mp4)

**[Watch the demo](apps/web/public/docs/demo.mp4)** (1 min 22 s, no sound). The full documentation is at `/docs` in the app.

> Project 02 of 05 from the *DevTools Blueprint* portfolio series.

---

## Features

- 🎨 **Visual canvas editor** — build pipelines by dragging and connecting nodes (powered by React Flow)
- 🔌 **8 node types** — webhook trigger, HTTP request, JS/template transform, branching filter, delay, Slack notify, log, and email
- 🚀 **Deploy & trigger** — every deployed pipeline gets a unique webhook URL (`/webhook/:webhookKey`)
- 🕒 **Versioning & rollback** — each save creates a new version; deploy or roll back to any version
- 📡 **Live execution logs** — watch runs stream node-by-node over WebSocket (Socket.io)
- 🧪 **Test runs** — execute a pipeline against a custom JSON payload without deploying
- 📊 **Run history & stats** — paginated run history with success rate and average duration
- 📖 **Codebase guides** — paste a public GitHub link to get a guide to that project: what it does, how it works, its stack, and which files to read first
- 📦 **Export** — download any pipeline as a standalone Node.js script
- 🧩 **JavaScript transforms** — reshape data with your own code (trusted users only)
- 🔁 **Background processing** — runs are queued and processed via BullMQ + Redis

---

## Tech Stack

| Layer    | Technologies |
|----------|--------------|
| **Client**   | Next.js 14 (App Router), React 18, React Flow v11, Monaco Editor, Framer Motion, SWR, Socket.io-client, Tailwind CSS, Lucide |
| **Server**   | Express, Prisma ORM, PostgreSQL, Redis, BullMQ, Socket.io, Zod, TypeScript |
| **Infra**    | Docker Compose (PostgreSQL 17 + Redis 7) |

---

## Architecture

```
apps/
  web/        Next.js app (port 3000)
  api/        prototype Express API + worker, Prisma (port 4000)
  hooks/      new: receives webhooks (port 4001)
  worker/     new: runs workflows and recovers lost work
packages/
  core/       workflow graph, planning, templates and filters
  engine/     durable execution: claim, retry, sweep, queue
  integrations/ adapter types, registry and built-in steps
  http/       fetch that blocks internal addresses
  db/         Drizzle schema, migrations and client for the new platform
  crypto/     AES-256-GCM encryption for stored credentials
  config/     shared tsconfig and environment validation
infra/        Docker Compose for local Postgres and Redis
docs/         BLUEPRINT.md
```

**Data model:** A `Pipeline` owns many `PipelineVersion`s (immutable snapshots of nodes + edges). Triggering a deployed pipeline creates a `PipelineRun`, which records one `NodeExecution` per node — including input, output, status, and duration.

---

## Node Types

| Type | Description |
|------|-------------|
| `webhook_trigger` | Entry point — receives the incoming HTTP payload |
| `http_request`    | Make an outbound HTTP call |
| `transform`       | Reshape data via JavaScript or a template |
| `filter`          | Branch the flow on a true/false condition |
| `delay`           | Pause execution for a set duration |
| `slack_notify`    | Send a Slack notification |
| `log`             | Write a log entry to the run timeline |
| `email`           | Send an email |

---

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) 24.7 or later (24.x) and [pnpm](https://pnpm.io/) 12
- [Docker](https://www.docker.com/) with Compose

### Run it

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.local.example apps/web/.env.local
pnpm infra:up                              # Postgres + Redis
# put a value in BETTER_AUTH_SECRET in apps/api/.env (the file says how)
pnpm --filter @app/api prisma:push         # prototype database
pnpm dev                                   # web on :3000, api on :4000
```

For the new schema:

```bash
cp packages/db/.env.example packages/db/.env
pnpm db:migrate
```

Open **http://localhost:3000** and start building.

---

## Configuration

### Server (`apps/api/.env`)

```env
DATABASE_URL="postgresql://pipedream:pipedream@localhost:5432/pipedream"
REDIS_URL="redis://localhost:6379"
PORT=4000
CLIENT_URL="http://localhost:3000"          # the exact address people open; login fails on any other
NODE_ENV="development"
BETTER_AUTH_SECRET="at least 32 random characters"
SIGNUPS_ENABLED="true"
REQUESTS_PER_MINUTE="300"                    # for each account
WEBHOOKS_PER_MINUTE="300"                    # for each webhook URL
LOG_LEVEL="info"
```

The server logs JSON, including each route's p50 and p95 latency once a minute. You can run several copies behind a load balancer if they share one Postgres and one Redis.

After pulling changes to `apps/api/prisma/schema.prisma`, run `pnpm --filter @app/api prisma:push`.

Pipelines made before accounts existed have no owner, so nobody sees them. After signing up, claim them:

```bash
pnpm --filter @app/api claim-pipelines you@example.com
```

### Client (`apps/web/.env.local`)

Set the API base URL (see `apps/web/.env.local.example`) to point at the server, e.g. `http://localhost:4000`. The browser calls the website’s own address and Next.js forwards to the API, so the login cookie stays on one domain. Live logs connect to the API directly, with a one-minute ticket.

---

## API Reference

Base URL: `http://localhost:4000`

Everything except `/webhook` and `/health` needs a session cookie. Accounts are handled by [Better Auth](https://better-auth.com) under `/api/auth`.

### Pipelines

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/api/pipelines` | List all pipelines |
| `POST` | `/api/pipelines` | Create a pipeline |
| `GET`  | `/api/pipelines/:id` | Get a pipeline |
| `PUT`  | `/api/pipelines/:id` | Update (auto-creates a new version) |
| `DELETE` | `/api/pipelines/:id` | Delete a pipeline |
| `POST` | `/api/pipelines/:id/deploy` | Deploy the active version |
| `POST` | `/api/pipelines/:id/rollback/:versionId` | Roll back to a version |
| `GET`  | `/api/pipelines/:id/versions` | List versions |
| `POST` | `/api/pipelines/:id/test` | Test run with a custom JSON payload |
| `POST` | `/api/pipelines/:id/export` | Download as a standalone Node.js script |
| `GET`  | `/api/pipelines/:id/runs` | Paginated run history |
| `GET`  | `/api/pipelines/:id/runs/:runId` | Get a single run |
| `GET`  | `/api/pipelines/:id/stats` | Success rate & average duration |

### Codebase guides

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET`  | `/api/guides` | List your guides |
| `POST` | `/api/guides` | Start a guide from `{ "url": "https://github.com/owner/repo" }` |
| `GET`  | `/api/guides/:id` | Get a guide and its progress |
| `DELETE` | `/api/guides/:id` | Delete a guide |

Set `ANTHROPIC_API_KEY` on the server for the written explanation, which sends up to 260 KB of the repository's files to Claude. Files that usually hold secrets are never fetched. Only public repositories work.

Each guide has a flow chart written by the AI, a code map drawn from the project's imports (JavaScript, TypeScript, Python, Go, Rust, Java, Kotlin, Scala, Ruby, PHP, C and C++), its routes and data models, and its recent activity. Everything except the written explanation and flow chart works without an AI key.

### Webhooks

| Method | Endpoint | Description |
|--------|----------|-------------|
| `ALL`  | `/webhook/:webhookKey` | Trigger a deployed pipeline |

Send an `Idempotency-Key` header to make retries safe: for 24 hours, the same key returns the first run instead of starting another. `429` and `503` answers include `Retry-After`.

---

## Money, phones and dates in templates

Workflows on the new platform can format values for any country. Text in quotes is fixed; an unquoted path is read from the data, so one workflow can take several currencies.

| Template | Result |
|----------|--------|
| `{{steps.trigger.amount \| from_minor:"USD" \| money:"USD"}}` | `8450` → `$84.50` |
| `{{steps.trigger.total \| money:steps.trigger.currency}}` | uses the order’s own currency |
| `{{steps.trigger.total \| money:"EUR":"de"}}` | `1234.5` → `1.234,50 €` |
| `{{steps.trigger.phone \| phone:"GB"}}` | `020 7946 0958` → `442079460958` |
| `{{steps.trigger.at \| date:"d MMM yyyy, HH:mm":"America/New_York"}}` | local time, daylight saving included |

Add a language after the time zone for month and day names, such as `"es"`. The prototype in `apps/api` doesn’t have these filters.

---

## Scripts

```bash
pnpm check         # typecheck, lint, test and build everything
pnpm test          # tests only; no Docker needed
pnpm db:generate   # create a migration after editing packages/db/src/schema.ts
pnpm db:migrate    # apply migrations
```

---

## License

Personal portfolio project.
