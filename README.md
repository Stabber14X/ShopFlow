# ShopFlow — Event-Driven Order Fulfillment Platform (NestJS)

ShopFlow is a native-process (no Docker) NestJS monorepo implementing an event-driven order fulfillment architecture using **PostgreSQL 16** (one dedicated database per service) and **RabbitMQ** (topic exchange, transactional outbox, manual ack, idempotent consumers, retries + DLQ, and request-response RPC).

- Full Markdown Specification: [Document/ShopFlow-Specification.md](Document/ShopFlow-Specification.md)
- Lifecycle & Saga Log Traces: [docs/LIFECYCLE_LOGS.md](docs/LIFECYCLE_LOGS.md)

---

## 1. Architecture Overview

```mermaid
flowchart LR
  Client([HTTP Client]) --> GW["API Gateway :3000"]
  GW -->|REST + x-request-id| Auth["Auth Service :3001<br/>auth_db"]
  GW -->|REST + JWT + x-request-id| Orders["Orders Service :3002<br/>orders_db"]
  GW -->|REST| Inv["Inventory Service :3003<br/>inventory_db"]
  GW -->|REST| Pay["Payment Service :3004<br/>payment_db"]
  GW -->|REST| Notif["Notification Worker :3005<br/>notification_db"]

  Orders <-->|Topic Exchange: shopflow.events| RMQ((RabbitMQ :5672))
  Inv <-->|fulfillment.events.inventory| RMQ
  Pay <-->|fulfillment.events.payment| RMQ
  Notif <-->|fulfillment.events.notification<br/>+ fulfillment.events.dead| RMQ
```

### Services & Database Ownership

> **Hard rule:** No service accesses another service's database directly. All cross-service coordination happens over REST or RabbitMQ.

| Service | App Directory | Port | Database | Core Tables |
| :--- | :--- | :---: | :--- | :--- |
| **API Gateway** | `apps/gateway` | `3000` | — | Stateless proxy + JWT guard |
| **Auth Service** | `apps/auth` | `3001` | `auth_db` | `users` |
| **Orders Service** | `apps/orders` | `3002` | `orders_db` | `orders`, `outbox`, `processed_events` |
| **Inventory Service** | `apps/inventory` | `3003` | `inventory_db` | `stock`, `reservations`, `processed_events` |
| **Payment Service** | `apps/payment` | `3004` | `payment_db` | `payments`, `processed_events` |
| **Notification Worker** | `apps/notification` | `3005` | `notification_db` | `notifications`, `processed_events`, `dead_letter_messages` |

### Shared Libraries

| Library | Path | Purpose |
| :--- | :--- | :--- |
| `@shopflow/contracts` | `libs/contracts` | Centralized Zod schemas, event/message patterns, and RabbitMQ queue options (`REQUEST_TIMEOUT_MS`, `fulfillmentEventsQueueOptions`, `fulfillmentRequestsQueueOptions`) |
| `@shopflow/common` | `libs/common` | PostgreSQL pool/transaction wrapper, `IdempotencyService`, `RetryInterceptor`, `CorrelationIdMiddleware`, `JwtAuthGuard`, `LoggingInterceptor`, `ZodValidationPipe`, `GlobalExceptionFilter`, lifecycle hooks |

---

## 2. Host Dependency Installation (No Docker)

ShopFlow runs as native Node.js processes against host-installed **PostgreSQL 16** and **RabbitMQ**.

### Windows
1. Install **Node.js 20+** (LTS).
2. Install **PostgreSQL 16** via the official Windows installer (runs as a Windows service on port `5432`).
3. Install **Erlang/OTP** and **RabbitMQ** via the official installers, then enable the management UI:
   ```powershell
   rabbitmq-plugins enable rabbitmq_management
   rabbitmqctl status
   ```

### macOS
```bash
brew install postgresql@16 rabbitmq
brew services start postgresql@16
brew services start rabbitmq
```

### Linux (Ubuntu / Debian)
```bash
sudo apt update
sudo apt install -y postgresql-16 rabbitmq-server
sudo systemctl enable --now postgresql rabbitmq-server
sudo rabbitmq-plugins enable rabbitmq_management
```

---

## 3. Project Setup & Database Initialization

### 3.1 Install Dependencies
```bash
npm install
```

### 3.2 Configure Environment Variables
Copy `.env.example` to `.env` (or copy each `apps/<service>/.env.example` to `apps/<service>/.env` for per-service overrides):

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

```bash
# macOS / Linux
cp .env.example .env
```

Per-service `.env` template:
```env
DATABASE_URL=postgresql://shopflow:shopflow_dev@localhost:5432/<service>_db
RABBITMQ_URL=amqp://guest:guest@localhost:5672
JWT_SECRET=dev-secret-change-in-production
PORT=3002
OUTBOX_POLL_INTERVAL_MS=1000
PAYMENT_FAILURE_RATE=0
RETRY_DELAY_MS=200
```

### 3.3 Create Databases, Apply Migrations & Seed Stock
```bash
# 1. Create the shopflow role and all 5 isolated databases (idempotent)
psql -U postgres -f scripts/init-databases.sql

# 2. Apply idempotent schema migrations to all 5 databases
npm run db:migrate

# 3. Seed sample inventory SKUs (LAPTOP-001, MOUSE-001, KEYBOARD-001, HEADSET-001, LOW-STOCK-001)
npm run db:seed
```

### 3.4 Pre-Flight & Port-Check Commands
Before starting services, verify RabbitMQ, PostgreSQL, and ports `3000`–`3005`:

```powershell
# Windows PowerShell
.\scripts\check-env.ps1

# Or manual port check on Windows:
3000..3005 | ForEach-Object { Get-NetTCPConnection -LocalPort $_ -State Listen -ErrorAction SilentlyContinue }
```

```bash
# macOS / Linux
bash scripts/check-env.sh

# Or manual port check:
lsof -i :3000-3005 -sTCP:LISTEN
```

---

## 4. Running the Services

Open six terminals and start each NestJS application natively:

```bash
# Terminal 1 — Auth (:3001)
npm run start:dev auth

# Terminal 2 — Orders (:3002)
npm run start:dev orders

# Terminal 3 — Inventory (:3003)
npm run start:dev inventory

# Terminal 4 — Payment (:3004)
npm run start:dev payment

# Terminal 5 — Notification (:3005)
npm run start:dev notification

# Terminal 6 — API Gateway (:3000)
npm run start:dev gateway
```

> **Windows Shutdown Note:** `SIGTERM` is unavailable on Windows. Press **`Ctrl+C`** (`SIGINT`) in any service terminal to trigger graceful shutdown (`onModuleDestroy → beforeApplicationShutdown → onApplicationShutdown`).

### Building All Services
```bash
npm run build:all
```

---

## 5. API Reference & End-to-End Walkthrough

All client traffic enters through the API Gateway at `http://localhost:3000`.

### 5.1 Health Checks
Every HTTP service exposes `GET /health`:
- `GET http://localhost:3000/health` (Gateway)
- `GET http://localhost:3001/health` (Auth — checks `auth_db`)
- `GET http://localhost:3002/health` (Orders — checks `orders_db` + RabbitMQ)
- `GET http://localhost:3003/health` (Inventory — checks `inventory_db` + RabbitMQ)
- `GET http://localhost:3004/health` (Payment — checks `payment_db` + RabbitMQ)
- `GET http://localhost:3005/health` (Notification — checks `notification_db` + RabbitMQ)

### 5.2 Happy-Path Order Fulfillment Demo

```bash
# 1. Register a user (201 -> { accessToken, userId })
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@shopflow.dev","password":"Password123!"}'

# 2. Login (200 -> { accessToken, userId })
TOKEN=$(curl -s -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"alice@shopflow.dev","password":"Password123!"}' | node -pe "JSON.parse(fs.readFileSync(0,'utf8')).accessToken")

# 3. Create an order (201 -> { orderId, status: "PENDING", total })
ORDER_ID=$(curl -s -X POST http://localhost:3000/api/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"sku":"LAPTOP-001","quantity":1,"unitPrice":1299.99}]}' | node -pe "JSON.parse(fs.readFileSync(0,'utf8')).orderId")

# 4. Wait ~1-2s for Outbox Relay -> Inventory -> Payment -> Orders -> Notification, then query order (status: "CONFIRMED")
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/orders/$ORDER_ID

# 5. Query shipment via RabbitMQ request-response (200 within 3s, or 503 on timeout)
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/orders/$ORDER_ID/shipment

# 6. Inspect payment and notification logs
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/payments/$ORDER_ID
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/notifications/$ORDER_ID
```

### 5.3 Compensation Flow Demo (Insufficient Stock)

```bash
# Order 10 units of LOW-STOCK-001 (only 2 seeded in stock)
BAD_ORDER_ID=$(curl -s -X POST http://localhost:3000/api/orders \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"items":[{"sku":"LOW-STOCK-001","quantity":10,"unitPrice":249.00}]}' | node -pe "JSON.parse(fs.readFileSync(0,'utf8')).orderId")

# Wait ~1-2s -> order status transitions automatically to CANCELLED
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/orders/$BAD_ORDER_ID

# Notification worker records ORDER_CANCELLED
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/notifications/$BAD_ORDER_ID
```

---

## 6. Testing

| Suite | Command | Dependencies | Coverage |
| :--- | :--- | :--- | :--- |
| **Typecheck** | `npm run typecheck` | None | Full monorepo TypeScript verification |
| **Unit & Lifecycle Suite** | `npm run test:unit` | None (in-memory) | `FR-01..06`, `NFR-01-01`, `T-01`–`T-10` |
| **Request/App Lifecycle** | `npm run test:lifecycle` | None (in-memory) | `T-01`, `T-02`, `T-03`, `T-07`, `T-09`, `T-10` |
| **Host Integration Suite** | `npm run test:integration` | Native PostgreSQL + RabbitMQ | `T-01`–`T-10` using isolated `*_test` DBs & unique queues |

Integration test isolation:
- Rebuilds `auth_test`, `orders_test`, `inventory_test`, `payment_test`, `notification_test` before running.
- Creates per-run RabbitMQ exchange (`shopflow.events_test_<runId>`) and queues (`fulfillment.events.*_test_<runId>`), cleaning them up in `afterAll`.

---

## 7. Project Structure

```text
ShopFlow/
├── apps/
│   ├── gateway/          # Port 3000 — API Gateway & JWT Guard
│   ├── auth/             # Port 3001 — Auth Service (auth_db)
│   ├── orders/           # Port 3002 — Orders Service + Outbox Relay + shipment.find RPC (orders_db)
│   ├── inventory/        # Port 3003 — Inventory Service + Idempotency + Retry (inventory_db)
│   ├── payment/          # Port 3004 — Payment & Refund Service (payment_db)
│   └── notification/     # Port 3005 — Notification Worker + DLQ Consumer (notification_db)
├── libs/
│   ├── contracts/        # Centralized Zod DTOs, event schemas, RabbitMQ queue options
│   └── common/           # Database module, HTTP pipeline, Idempotency, RetryInterceptor, Lifecycle hooks
├── migrations/           # Repeatable SQL migrations per service
├── scripts/              # init-databases.sql, migrate.ts, seed-inventory.ts, build-all.js, check-env.{ps1,sh}
├── test/
│   ├── lifecycle.spec.ts # Request & application lifecycle tests
│   ├── unit/             # In-memory saga, auth, outbox, idempotency, compensation & retry/DLQ tests
│   └── integration/      # Full real PostgreSQL + RabbitMQ integration suite (T-01..T-10)
├── docs/
│   └── LIFECYCLE_LOGS.md # Verified request, saga, and startup/shutdown log traces
├── Document/
│   └── ShopFlow-Specification.md # Complete Markdown specification & architecture guide
├── nest-cli.json
├── package.json
└── README.md
```

---

## 8. Key Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **No `SIGTERM` on Windows** | Use `Ctrl+C` (`SIGINT`); `app.enableShutdownHooks()` handles `SIGINT` cleanly |
| **RabbitMQ offline during order creation** | Transactional Outbox persists `order.created` in PostgreSQL; Outbox Relay publishes automatically once RabbitMQ recovers |
| **Queue declaration `PRECONDITION_FAILED`** | All producers and consumers import queue options from `@shopflow/contracts` (`libs/contracts/src/queues.ts`) |
| **Duplicate event deliveries** | `processed_events(event_id, consumer)` + domain unique constraints (`payments.order_id`, `notifications(order_id, type)`, `reservations(order_id, sku)`) |
| **Test data pollution** | Integration tests rebuild isolated `*_test` DBs and use UUID-suffixed exchanges/queues |
| **Port conflicts** | Override `PORT` via per-service `.env` and run `scripts/check-env.ps1` / `scripts/check-env.sh` |
