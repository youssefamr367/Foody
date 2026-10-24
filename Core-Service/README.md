# Core Service

The core backend of Foody: identity, restaurants, branches, products and
role-based access control. It is an Express 5 + TypeScript service on top of
Postgres (Knex), Redis and RabbitMQ, and it serves both the public API used by
clients and an internal API used by sibling services such as the order service.

## Requirements

- Node.js 20+ (developed against v25)
- Postgres 14+
- Redis 6+
- RabbitMQ 3.11+

All three backing services are expected on `localhost` by default; see
[Configuration](#configuration).

## Getting started

```bash
npm install
# create .env with the variables listed under Configuration
npm run migrate          # creates all tables and seeds RBAC roles/permissions
npm run dev              # tsx watch, listens on PORT (default 3000)
```

The outbox publisher runs as a separate process:

```bash
npm run worker:dev
```

Smoke test once the server is up:

```bash
curl http://localhost:3000/api/health          # -> OK
curl "http://localhost:3000/api/restaurants?limit=2"
```

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | API server with reload (`tsx watch src/server`) |
| `npm run worker:dev` | Outbox drain worker with reload |
| `npm run build` | Type-check and emit to `dist/` |
| `npm start` / `npm run worker` | Run the compiled server / worker |
| `npm run migrate` | Apply pending migrations |
| `npm run migrate:rollback` | Roll back the last batch |
| `npm run migrate:status` | List applied and pending migrations |
| `npm run migrate:make <name>` | Create a new migration file |
| `npm run test:api` | API tests (`tests/api/*.test.ts`) |
| `npm run test:api:types` | Type-check the test project only |

## Configuration

Every variable is validated by Zod at startup in `src/lib/config/env.ts`; the
process exits if a required one is missing. Variables without a default are
required.

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DB_HOST` / `DB_PORT` | `localhost` / `5432` | Postgres connection |
| `DB_USERNAME` | `postgres` | |
| `DB_PASSWORD` | — | required |
| `DB_NAME` | — | required |
| `DB_POOL_MAX` | `10` | Knex pool ceiling |
| `DB_MIGRATION_DIRECTORY` | — | e.g. `src/migrations` |
| `DB_MIGRATION_EXTENSION` | — | e.g. `ts` |
| `ACCESS_SECRET` / `REFRESH_SECRET` | — | JWT signing secrets |
| `ACCESS_EXPIRES_IN` / `REFRESH_EXPIRES_IN` | — | seconds |
| `NODE_ENV` | — | `production` turns on `secure` cookies |
| `CORS_ORIGINS` | `http://localhost:3000` | comma-separated |
| `REDIS_HOST` / `REDIS_PORT` | `localhost` / `6379` | cache and idempotency store |
| `REDIS_PASSWORD` | `""` | |
| `MAILJET_API_KEY` / `MAILJET_SECRET_KEY` | — | transactional email |
| `MAILJET_FROM_EMAIL` / `MAILJET_FROM_NAME` | — | sender identity |
| `INTERNAL_API_KEY` | `""` | shared secret for internal routes; they answer 500 while it is empty |
| `RABBITMQ_URL` | `amqp://guest:guest@localhost:5672` | |
| `RABBITMQ_CORE_EVENTS_EXCHANGE` | `core.events` | topic exchange for published events |
| `OUTBOX_DRAIN_CRON` | `* * * * * *` | 6-field cron; default is every second |
| `OUTBOX_BATCH_SIZE` | `50` | rows claimed per drain pass |

## Architecture

```
src/
  server.ts            HTTP entrypoint, graceful shutdown
  worker.ts            outbox worker entrypoint
  app.ts               Express app: helmet, cors, json, cookies, correlation id, /api, error handler
  routes.ts            mounts every feature router under /api
  app/<feature>/       routes -> controller -> service -> repository, plus dto/, entity/, errors.ts
  lib/                 cross-cutting concerns (see below)
  pkg/                 infrastructure adapters behind interfaces (redis, mailjet, rabbitmq, time)
  migrations/          Knex migrations, including the RBAC seed
```

Each feature in `src/app/` follows the same four layers: the router wires
middleware, the controller validates input and shapes the response, the service
holds the business rules, and the repository owns the SQL. Dependencies are
resolved through tsyringe — `src/lib/di/container.ts` registers the
implementations and `src/lib/di/tokens.ts` holds the injection tokens, so
routers resolve controllers rather than constructing them.

`src/pkg/` keeps infrastructure behind interfaces (`ICacheProvider`,
`IEmailProvider`, the message broker), so Redis, Mailjet and RabbitMQ can be
swapped or faked without touching feature code.

### Cross-cutting middleware (`src/lib/`)

- `auth/guard.ts` — `authenticate` reads the `access_token` cookie, verifies it
  and populates `req.user`; a missing cookie produces
  `401 User not authenticated`.
- `auth/rbac.ts` — `rbac({resource, action})` checks a permission;
  `requireRestaurantMember(param)` and `requireBranchAccess(param)` confirm the
  caller is scoped to the restaurant or branch named in the route params.
- `auth/api-key.ts` — `requireInternalApiKey` compares the `api-key` header
  against `INTERNAL_API_KEY` and guards every internal route.
- `utils/cookie.ts` — `setAuthCookies` issues the `access_token` (1h) and
  `refresh_token` (7d) cookies, both `httpOnly` and `secure` in production.
- `cache/withCache.ts` — `withCache(ttlSeconds)` caches GET responses in Redis.
- `idempotency/idempotency.ts` — replays the stored response for a repeated
  `Idempotency-Key` on POST/PATCH/PUT, with a one-day TTL. In `strict: true`
  mode a missing key is a `400`.
- `validation/validate.ts` — `validateBody(DTO, body)` via class-validator and
  class-transformer; failures are flattened into one message.
- `http/response.ts` — `sendSuccess` and `sendPaginated` produce every success
  body.
- `http/pagination/` — cursor pagination and the `?filter[field][op]=value`
  query parser.
- `correlation/correlationId.ts` — attaches `req.correlationId`, which the
  logger includes on every error.
- `error/errorHandler.ts` — operational `AppError`s return their own status and
  message; anything else becomes `500 Something went wrong`.

### Response shape

Success:

```json
{ "success": true, "data": {}, "meta": {} }
```

Paginated success, where `data` is an array:

```json
{ "success": true, "data": [], "meta": { "nextCursor": null, "hasMore": false, "count": 0 } }
```

Errors are `{ "error": "message" }` with the appropriate status code.

### Pagination and filtering

List endpoints accept `?cursor=`, `?limit=` (default 20, max 1000), `?sortBy=`
and `?sortOrder=asc|desc`. `sortBy` is restricted to a per-endpoint allow-list.
Filters use bracket syntax with the operators `eq`, `gt`, `lt`, `gte`, `lte`,
`like` and `in`:

```
GET /api/restaurants?limit=10&sortOrder=desc&filter[status][eq]=active&filter[id][in]=1,2,3
```

Express is configured with the extended query parser so the bracket form parses
into nested objects.

### Events and the outbox

Writes that other services care about are appended to an `events_outbox` table
inside the same transaction as the state change. The worker drains the outbox on
the `OUTBOX_DRAIN_CRON` schedule: it claims a batch with
`FOR UPDATE SKIP LOCKED`, publishes each row to the `core.events` topic exchange
with publisher confirms, and marks the row dispatched. A publish failure records
the error, increments `attempts` and stops the batch. `SKIP LOCKED` makes the
drain safe to run in more than one worker at a time.

Event types are declared in `src/lib/events/event-types.ts` and consumers bind
on the routing keys `product.*`, `branch.*`, `restaurant.*` and `rbac.*`:

| Event | Routing key |
| --- | --- |
| Product stock changed | `product.stock.changed` |
| Product price changed | `product.price.changed` |
| Branch updated | `branch.updated` |
| Branch deactivated | `branch.deactivated` |
| Restaurant suspended | `restaurant.suspended` |
| RBAC permissions changed | `rbac.permissions_changed` |

Those constants are a contract: changing one requires changing the consumers'
bindings too.

## API

Everything is mounted under `/api`. Authenticated routes read the
`access_token` cookie. Routes with an `internal/` segment are
service-to-service and require the `api-key` header instead.

### Health

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/health` | public — pings the database, `OK` or `500 db down` |

### Auth

| Method | Path | Access |
| --- | --- | --- |
| POST | `/api/auth/register` | public — sets auth cookies |
| POST | `/api/auth/login` | public — sets auth cookies |
| POST | `/api/auth/forget-password` | public — `Idempotency-Key` header required |
| POST | `/api/auth/reset-password` | public |
| POST | `/api/auth/refresh` | refresh cookie — issues a new access cookie |
| POST | `/api/auth/accept-invite` | public |

`register` takes `name`, `email`, `password`, `phone` (max 11 characters) and
`role`, one of `customer`, `delivery_agent`, `restaurant_user` or
`system_admin`.

### Users

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/user/me` | authenticated |
| PATCH | `/api/user/me` | authenticated |
| GET | `/api/user/internal/agents/:id` | internal |

### Customer addresses

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/customer/addresses` | authenticated |
| POST | `/api/customer/addresses` | authenticated |
| PATCH | `/api/customer/addresses/:addressId` | authenticated |
| DELETE | `/api/customer/addresses/:addressId` | authenticated |
| GET | `/api/customer/addresses/internal/:id` | internal |

### Restaurants

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/restaurants` | public — paginated and filterable |
| GET | `/api/restaurants/:id` | public |
| POST | `/api/restaurants` | authenticated; `system_admin` enforced in the service |
| PATCH | `/api/restaurants/:id` | restaurant member + `core:restaurant:update` |
| PATCH | `/api/restaurants/:id/status` | authenticated; `system_admin` enforced in the service |

### Branches

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/branches/nearby` | public — cached |
| GET | `/api/restaurants/:restaurantId/branches` | public |
| POST | `/api/restaurants/:restaurantId/branches` | restaurant member + `core:branch:create` |
| PATCH | `/api/branches/:id` | branch access + `core:branch:update` |
| PATCH | `/api/branches/:id/status` | authenticated; `system_admin` enforced in the service |
| GET | `/api/internal/branches` | internal — batch by `ids`, 60s cache |
| GET | `/api/internal/branches/:id` | internal — 60s cache |

The batch route is declared before the `:id` route so Express does not match the
literal `ids` query against the path parameter. The 60s TTL is deliberately
short: it sits on the order-placement hot path, and branch toggles propagate
through the `branch.*` events.

### Products

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/restaurants/:restaurantId/categories` | public |
| GET | `/api/branches/:branchId/products` | public |
| GET | `/api/products/:id` | public |
| GET | `/api/restaurants/:restaurantId/products` | restaurant member + `core:product:read` |
| POST | `/api/restaurants/:restaurantId/products` | restaurant member + `core:product:create` |
| PATCH | `/api/products/:id` | branch access + `core:product:update` |
| GET | `/api/internal/branches/:id/products` | internal |
| POST | `/api/internal/branches/:id/reserve-stock` | internal |
| POST | `/api/internal/branches/:id/release-stock` | internal |

### RBAC and members

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/roles/:role/permissions` | public |
| GET | `/api/internal/rbac/permissions` | internal — 5min cache |
| POST | `/api/restaurants/:restaurantId/members` | restaurant member + `core:member:create` |
| GET | `/api/restaurants/:restaurantId/members` | restaurant member + `core:member:read` |
| PATCH | `/api/restaurants/:restaurantId/members/:memberId` | restaurant member + `core:member:update` |
| DELETE | `/api/restaurants/:restaurantId/members/:memberId` | restaurant member + `core:member:delete` |
| PUT | `/api/restaurants/:restaurantId/members/:memberId/branches` | restaurant member + `core:member:update` |

Roles and permissions are seeded by the `20261023092733__seed_rbac_data`
migration, so a freshly migrated database already has a usable permission set.

