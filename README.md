# Foody

A multi-tenant food ordering and delivery backend. Restaurants sign up, add branches, staff and products, and set who may do what through role-based access control. Customers place orders against a branch, pay through a hosted checkout, and the order is assigned to a delivery agent and tracked to completion — with restaurant and agent balances settled along the way.

The platform is split into two independently deployable TypeScript services that talk to each other over an internal HTTP API and over RabbitMQ.

## Services

| Service | Responsibility |
| --- | --- |
| [`Core-Service`](./Core-Service) | Identity and catalogue: authentication, users, restaurants, branches, products and categories, customer addresses, and the RBAC model (roles, permissions, members, member-branch assignments). Serves both the public API and an internal API for sibling services. |
| [`Order-Service`](./Order-Service) | Everything after checkout: orders and order items, order status transitions, payment sessions and webhooks, delivery-agent presence, assignment and earnings, and restaurant/agent finance balances. |

Each service owns its own Postgres schema and migrations. `Order-Service` never reads `Core-Service` tables directly — it calls the internal API through a core client and caches what it needs in Redis, and it reacts to core domain events delivered over RabbitMQ.

## Architecture

Both services follow the same layered, per-feature structure:

```
src/app/<feature>/
  controller/   HTTP handlers
  service/      Business rules
  repository/   Knex queries
  entity/       Table row types
  dto/          Request and response shapes, validated with class-validator
  routes.ts     Router wiring
  enums.ts errors.ts types.ts
src/lib/
  auth/         JWT verification, route guards, RBAC checks
  cache/        Redis helpers
  config/env.ts Zod-validated environment, checked at startup
  knex/         Connection and migration config
```

Shared conventions across both services:

- **Dependency injection** with `tsyringe`
- **Validation** with `class-validator` DTOs for requests and Zod for environment variables, so a missing variable stops the process instead of failing at runtime
- **Transactional outbox** — domain events are written in the same transaction as the data change, then published by a separate worker process
- **Idempotency** for payment webhooks and retried requests, backed by Redis
- **Internal API key** guarding the service-to-service routes

## Tech stack

| Concern | Choice |
| --- | --- |
| Language | TypeScript on Node.js 20+ |
| HTTP | Express 5 with Helmet and CORS |
| Database | PostgreSQL via Knex, with migrations per service |
| Cache / presence | Redis (`ioredis`) |
| Messaging | RabbitMQ (`amqplib` with `amqp-connection-manager`) |
| Auth | JWT access and refresh tokens, bcrypt password hashing |
| Realtime | Socket.IO with the Redis adapter (order tracking, agent presence) |
| Scheduling | `croner` / `node-cron` for assignment sweeps and settlement jobs |
| Email | Mailjet (password resets, member invitations) |
| Payments | Kashier hosted checkout with webhook verification |
| Tests | `node:test` with Supertest against the HTTP layer |

## Getting started

Both services need Postgres, Redis and RabbitMQ. Start each service in its own terminal:

```bash
cd Core-Service
npm install
# create .env — every variable is listed in Core-Service/README.md
npm run migrate          # creates tables and seeds roles/permissions
npm run dev              # API on PORT (default 3000)
npm run worker:dev       # outbox publisher, separate process
```

```bash
cd Order-Service
npm install
# create .env — REGIONS plus a DB_<region>_* and ARCHIVE_DB_<region>_* set each
npm run migrate:all          # migrate every configured region
npm run partitions:create    # create the order table partitions
npm run dev                  # API on PORT (default 4000)
npm run worker               # consumes core events and drains the outbox
```

`Order-Service` is sharded by region: `REGIONS` lists the active regions, and each one gets its own live database and an archive database for completed orders.

Smoke test:

```bash
curl http://localhost:3000/api/health
```

`Core-Service/README.md` documents every environment variable, script and endpoint for that service.

## Repository layout

```
Core-Service/    Identity, restaurants, branches, products, RBAC
Order-Service/   Orders, payments, delivery assignment, finance
```

## Housekeeping

Two things to fix before anyone else clones this:

- There is no `.gitignore`, so `node_modules/` and both services' `.env` files are
  tracked. Add one, untrack those paths, and replace the committed `.env` files
  with `.env.example` templates — the real values (database passwords, JWT
  secrets, Mailjet keys) should be rotated once they leave git history.
- `Order-Service` is missing its entry points and build config: `src/server.ts`,
  `src/worker.ts`, `tsconfig.json`, `src/migrations/`, `scripts/` and `tests/`
  are not committed, so that service cannot be built or started from a fresh
  clone even though all its feature code is there.
