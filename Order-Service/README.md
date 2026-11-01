# Order Service

Everything that happens after a Foody customer presses checkout: placing and tracking orders, taking payment, assigning a delivery agent, and settling the money afterwards. It is an Express 5 + TypeScript service on Postgres (Knex), Redis and RabbitMQ, sharded by region, and it depends on `Core-Service` for identity, branches, products and permissions.

## Responsibilities

| Area | What it does |
| --- | --- |
| **Orders** | Place an order against a branch, read it back by public id, list a customer's or a branch's orders, cancel, and drive the status machine through to delivery |
| **Payments** | Create a Kashier hosted-checkout session per order, verify and record webhook callbacks idempotently, and keep a transaction ledger |
| **Agents** | Delivery-agent presence (online/offline), earnings per delivery, and periodic settlement |
| **Assignment** | Match pending orders to available agents on a scheduled sweep |
| **Finance** | Restaurant balance per branch, with the ledger entries behind it |

## Design

```
src/app/<feature>/        order, payment, agent, assignment, finance
  controller/             HTTP handlers
  service/                business rules
  repository/             Knex queries
  entity/                 table row types
  dto/                    request and response shapes (class-validator)
  routes.ts               router wiring, guards, idempotency and caching
src/lib/
  auth/                   JWT verification, route guard, RBAC checks
  sharding/               region resolver middleware
  knex/shards.ts          one connection pool per region, plus archive pools
  core-client/            typed HTTP client for Core-Service internal API
  core-events/            RabbitMQ consumer for core domain events
  events/                 transactional outbox, drain loop, event types
  idempotency/            Redis-backed idempotency keys
  jobs/                   job registry and scheduler
  cache/                  withCache helper over Redis
  http/                   cursor pagination, params, response envelope
src/pkg/
  payments/kashier/       Kashier client and webhook signature verification
  messaging/rabbitmq/     broker client behind an interface
  cache/redis.ts          Redis client behind an interface
  utils/                  money, retry, time
```

Points worth knowing:

- **Region sharding.** `REGIONS` lists active regions, and each has its own live database plus an archive database for completed orders. Reads may span regions; writes must name exactly one, so `requireConcreteRegion` rejects `region=all` on write routes before the service layer ever sees them.
- **Idempotency.** `POST /orders` and the payment webhook run behind `idempotency()`, so a retried request returns the original result instead of creating a second order or double-crediting a payment.
- **Transactional outbox.** Domain events are written in the same transaction as the data change and published later by the worker, so an event is never emitted for a change that rolled back.
- **No cross-service database reads.** Branch, product, address and RBAC data is fetched through `core-client` over the internal API and cached in Redis; core domain events keep that cache fresh.
- **Realtime.** Socket.IO with the Redis adapter pushes order status to customers and keeps agent presence, with a heartbeat interval of `WS_HEARTBEAT_SEC`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | API server with reload (`tsx watch src/server.ts`) |
| `npm run worker` | Core-event consumer and outbox drain |
| `npm run build` / `start` | Compile to `dist/`, then run it |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run migrate` / `migrate:rollback` / `migrate:status` / `migrate:make` | Knex migrations for one region |
| `npm run migrate:all` | Migrate every configured region |
| `npm run partitions:create` | Create the order table partitions |
| `npm run db:reset` | Drop, re-migrate and seed |
| `npm run test:api` | API tests under `tests/api` |

## Configuration

Every variable is validated at startup in `src/lib/config/env.ts`.

| Group | Variables |
| --- | --- |
| HTTP | `PORT`, `NODE_ENV`, `CORS_ORIGINS` |
| Auth | `ACCESS_SECRET`, `REFRESH_SECRET`, `ACCESS_EXPIRES_IN`, `REFRESH_EXPIRES_IN` |
| Sharding | `REGIONS`, `DB_POOL_MAX`, `DB_MIGRATION_DIRECTORY`, `DB_MIGRATION_EXTENSION` |
| Per region | `DB_<region>_HOST`, `_PORT`, `_USERNAME`, `_PASSWORD`, `_NAME` and the matching `ARCHIVE_DB_<region>_*` set |
| Redis | `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` |
| RabbitMQ | `RABBITMQ_URL`, `RABBITMQ_CORE_EVENTS_EXCHANGE`, `_QUEUE`, `_BINDINGS`, `_DLX`, `_DLQ`, `RABBITMQ_PREFETCH`, `RABBITMQ_ORDER_EVENTS_EXCHANGE` |
| Outbox | `OUTBOUND_EVENTS_DRAIN_TICK_SEC`, `OUTBOUND_EVENTS_BATCH_SIZE` |
| Core service | `CORE_SERVICE_BASE_URL`, `CORE_INTERNAL_API_KEY` |
| Realtime | `WS_HEARTBEAT_SEC` |
| Payments | `KASHIER_BASE_URL`, `KASHIER_FEP_BASE_URL`, `KASHIER_MERCHANT_ID`, `KASHIER_API_KEY`, `KASHIER_SECRET_KEY`, `KASHIER_PAYMENT_TYPE`, `KASHIER_RETURN_URL`, `KASHIER_FAIL_URL`, `KASHIER_WEBHOOK_URL`, `PAYMENT_SESSION_TIMEOUT_MIN`, `ONLINE_PAYMENT_REGIONS` |

## Getting started

Needs Postgres (one database per region, plus an archive database each), Redis, RabbitMQ, and a running `Core-Service` with the same `INTERNAL_API_KEY`.

```bash
npm install
# create .env from the table above
npm run migrate:all
npm run partitions:create
npm run dev
npm run worker      # in a second terminal
```

## Incomplete in this repository

The feature code is committed, but the files that tie it together are not yet
tracked: `src/server.ts`, `src/worker.ts`, `tsconfig.json`, `src/migrations/`,
`scripts/` and `tests/` are all missing, so the service cannot be built or
started from a fresh clone. Commit them (and add a `.gitignore` so
`node_modules/` and `.env` stop being tracked) before anyone else tries to run
it.
