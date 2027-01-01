# ShopFlow Development Specification & Architecture Guide

> **Version:** 1.0 · **Date:** December 31, 2026 · **Runtime Constraint:** Native processes only (no Docker)

---

## 1. Document Overview

### 1.1 Purpose

This document is the complete Markdown reference for the **ShopFlow** platform — covering the Software Requirements Specification (SRS), system topology, database ownership, asynchronous saga & compensation workflows, NestJS implementation architecture, testing strategy, and native host operations.

### 1.2 Scope

ShopFlow is an event-driven order fulfillment platform implemented as a NestJS monorepo comprising **six** native Node.js applications and **two** shared internal libraries:

| Service | App Path | HTTP Port | Owned Database | Role |
| :--- | :--- | :---: | :--- | :--- |
| **API Gateway** | `apps/gateway` | `3000` | None | Single HTTP entry point, JWT verification, correlation ID propagation, downstream REST proxy |
| **Auth Service** | `apps/auth` | `3001` | `auth_db` | User registration, login, bcrypt password hashing, 24h JWT issuance |
| **Orders Service** | `apps/orders` | `3002` | `orders_db` | Order creation, Transactional Outbox + Relay, saga state transitions, `shipment.find` request-response |
| **Inventory Service** | `apps/inventory` | `3003` | `inventory_db` | Atomic stock reservation (`FOR UPDATE`), stock release on cancellation, idempotent consumer |
| **Payment Service** | `apps/payment` | `3004` | `payment_db` | Simulated card charging (configurable failure rate), automatic refund on cancellation |
| **Notification Worker** | `apps/notification` | `3005` | `notification_db` | Idempotent notification persistence + Dead Letter Queue (`fulfillment.events.dead`) inspector |

Shared libraries:
- `libs/contracts` (`@shopflow/contracts`): Single source of truth for all Zod schemas, DTO types, event/message patterns, and RabbitMQ queue options.
- `libs/common` (`@shopflow/common`): Shared PostgreSQL `DatabaseService`/`DatabaseModule`, `IdempotencyService`, `RetryInterceptor`, HTTP lifecycle components, environment loader, and health utilities.

### 1.3 Glossary

| Term | Definition |
| :--- | :--- |
| **Saga** | A long-running cross-service transaction coordinated via asynchronous events, with compensating actions on failure. |
| **Transactional Outbox** | Pattern where business data and pending domain events are written in the same ACID database transaction, then relayed asynchronously to the broker. |
| **DLQ (Dead Letter Queue)** | Holds messages that exhausted retries or violated contracts (`fulfillment.events.dead`) for manual inspection. |
| **Idempotent Consumer** | A consumer that produces the same side effect at most once even when the same message is delivered multiple times (`processed_events` table). |
| **Correlation ID** | A unique identifier (`x-request-id`) propagated across all service calls and log lines for a single request. |

---

## 2. Software Requirements Specification (SRS)

### 2.1 Functional Requirements

#### FR-01: User Registration and Login
- **FR-01-01**: Users register with email and password (`POST /api/auth/register`).
- **FR-01-02**: Registration returns HTTP `201` with `{ accessToken, userId }`.
- **FR-01-03**: Users log in (`POST /api/auth/login`) and receive HTTP `200` with `{ accessToken, userId }`; invalid credentials return `401`.
- **FR-01-04**: JWT includes `sub`, `userId`, `email`, and `roles` claims.
- **FR-01-05**: Token expiration is `24h`.

#### FR-02: Order Creation
- **FR-02-01**: Authenticated users submit orders via `POST /api/orders` with `items: [{ sku, quantity, unitPrice }]`.
- **FR-02-02**: Initial order status is `PENDING`.
- **FR-02-03**: `orders` insert and `outbox` (`order.created`) insert commit atomically in a single PostgreSQL transaction.
- **FR-02-04**: Returns HTTP `201` with `{ orderId, status, total, items, createdAt }`.
- **FR-02-05**: Request body validated via `ZodValidationPipe(CreateOrderSchema)`; invalid payloads return `400`.

#### FR-03: Inventory Reservation
- **FR-03-01**: Inventory Service consumes `order.created`.
- **FR-03-02**: Locks target SKU rows (`SELECT ... FOR UPDATE ORDER BY sku`) and checks stock sufficiency for all items.
- **FR-03-03**: If sufficient, atomically decrements `stock`, records `reservations`, marks `processed_events`, and publishes `inventory.reserved`.
- **FR-03-04**: If insufficient (or unknown SKU), marks `processed_events` and publishes `inventory.reservation_failed`.
- **FR-03-05**: Duplicate deliveries for the same `eventId` or `orderId` leave stock unchanged.

#### FR-04: Payment Processing
- **FR-04-01**: Payment Service consumes `inventory.reserved`.
- **FR-04-02**: Simulates card charging (always succeeds by default; configurable via `PAYMENT_FAILURE_RATE` for tests).
- **FR-04-03 / FR-04-04**: Publishes `payment.succeeded` or `payment.failed` and persists to `payment_db.payments`.
- **FR-04-05**: Duplicate deliveries never charge an order twice (`processed_events` + `UNIQUE(order_id)`).

#### FR-05: Order Confirmation and Notification
- **FR-05-01 / FR-05-02**: Orders Service consumes `payment.succeeded`, updates `orders.status = 'CONFIRMED'`, and publishes `order.confirmed` via outbox.
- **FR-05-03 / FR-05-04**: Notification Worker consumes `order.confirmed` and records a single `ORDER_CONFIRMED` notification per order (`UNIQUE(order_id, type)` + `processed_events`).

#### FR-06: Compensation Flow
- **FR-06-01 / FR-06-02**: On `inventory.reservation_failed` (or `payment.failed`), Orders Service sets `orders.status = 'CANCELLED'` and publishes `order.cancelled`.
- **FR-06-03**: Payment Service consumes `order.cancelled`; if a `SUCCEEDED` payment exists for the order, updates status to `REFUNDED` and publishes `payment.refunded`.
- **FR-06-04**: Notification Worker consumes `order.cancelled` (and `payment.refunded`) and persists corresponding notification logs. Inventory Service also releases any `RESERVED` stock back to `stock` when an order is cancelled after reservation.

#### FR-07: Order and Shipment Queries
- **FR-07-01**: `GET /api/orders/:id` returns order details for authenticated users.
- **FR-07-02**: `GET /api/orders/:id/shipment` sends `shipment.find` over RabbitMQ `fulfillment.requests` (request-response pattern).
- **FR-07-03 / FR-07-04**: Returns HTTP `503` if no reply arrives within `3000ms` (`REQUEST_TIMEOUT_MS`) or if the fulfillment handler is unavailable.

#### FR-08: Health Checks
- **FR-08-01 / FR-08-02**: Every HTTP service exposes `GET /health` returning `{ status, service, checks, timestamp }`, verifying PostgreSQL and RabbitMQ connectivity where applicable.

### 2.2 Non-Functional Requirements

| ID | Category | Implementation |
| :--- | :--- | :--- |
| **NFR-01-01** | Reliability (No message loss) | Transactional outbox in `orders_db.outbox`; orders succeed even when RabbitMQ is offline and relay once recovered |
| **NFR-01-02** | At-least-once processing | All RMQ consumers run with `noAck: false` and call `channel.ack(msg)` only after handler completion |
| **NFR-01-03** | Retry & DLQ | `RetryInterceptor` retries up to 3 times (`x-retry-count`), then calls `nack(msg, false, false)` routing to `fulfillment.events.dead` |
| **NFR-01-04** | Idempotency | Per-service `processed_events(event_id, consumer)` table checked and updated atomically |
| **NFR-02-01** | Correlation ID | `CorrelationIdMiddleware` reads/generates `x-request-id`, sets response header, and logs it across stages |
| **NFR-02-02** | Request lifecycle logs | Ordered logs: `[Middleware]` → `[Guard]` → `[Interceptor-In]` → `[Pipe]` → `[Handler]` → `[Interceptor-Out]` (and `[Filter]` on errors) |
| **NFR-02-03** | App lifecycle logs | Logs `onModuleInit` → `onApplicationBootstrap` on startup; `onModuleDestroy` → `beforeApplicationShutdown` → `onApplicationShutdown` on shutdown |
| **NFR-03-01..03** | Performance | Order creation < 500ms P95; shipment query timeout 3000ms; configurable outbox poll interval (default `1000ms`) |
| **NFR-04-01..03** | Maintainability | Centralized contracts in `libs/contracts`; idempotent SQL migrations; isolated test DBs and unique test queues |
| **NFR-05-01..03** | Platform Constraints | Native Node.js processes, host PostgreSQL 16 & RabbitMQ, Windows shutdown via `SIGINT` (`Ctrl+C`) |

---

## 3. System Architecture & Workflows

### 3.1 Service Topology

```mermaid
flowchart LR
  Client([Client]) -->|HTTP| GW[API Gateway :3000]
  GW -->|REST| Auth[Auth Service :3001<br/>auth_db]
  GW -->|REST| Orders[Orders Service :3002<br/>orders_db]
  GW -->|REST| Inv[Inventory Service :3003<br/>inventory_db]
  GW -->|REST| Pay[Payment Service :3004<br/>payment_db]
  GW -->|REST| Notif[Notification Worker :3005<br/>notification_db]

  Orders <-->|RabbitMQ topic exchange:<br/>shopflow.events| RMQ((RabbitMQ))
  Inv <-->|fulfillment.events.inventory| RMQ
  Pay <-->|fulfillment.events.payment| RMQ
  Notif <-->|fulfillment.events.notification<br/>+ fulfillment.events.dead| RMQ
```

### 3.2 Database Ownership

**Hard rule:** No service accesses another service's database directly.

| Service | Database | Core Tables |
| :--- | :--- | :--- |
| Auth | `auth_db` | `users` |
| Orders | `orders_db` | `orders`, `outbox`, `processed_events` |
| Inventory | `inventory_db` | `stock`, `reservations`, `processed_events` |
| Payment | `payment_db` | `payments`, `processed_events` |
| Notification | `notification_db` | `notifications`, `processed_events`, `dead_letter_messages` |

### 3.3 Happy-Path Order Fulfillment Saga

```mermaid
sequenceDiagram
  participant C as Client
  participant GW as API Gateway :3000
  participant O as Orders :3002
  participant R as Outbox Relay
  participant I as Inventory :3003
  participant P as Payment :3004
  participant N as Notification :3005

  C->>GW: POST /api/orders (Bearer JWT)
  GW->>O: Forward POST /api/orders + x-request-id
  O->>O: TX: INSERT orders (PENDING) + INSERT outbox (order.created)
  O-->>GW: 201 { orderId, status: PENDING, total }
  GW-->>C: 201 { orderId, status: PENDING, total }
  R->>I: RabbitMQ publish order.created
  I->>I: Check processed_events, decrement stock
  I->>P: Publish inventory.reserved
  P->>P: Check processed_events, charge card
  P->>O: Publish payment.succeeded
  O->>O: TX: status = CONFIRMED + INSERT outbox (order.confirmed)
  R->>N: Publish order.confirmed
  N->>N: Check processed_events, insert notification
```

### 3.4 Compensation Flow

```mermaid
flowchart TD
  InvFail[Inventory Service<br/>publishes inventory.reservation_failed] --> OrdersCancel[Orders Service<br/>sets CANCELLED, publishes order.cancelled]
  PayFail[Payment Service<br/>publishes payment.failed] --> OrdersCancel
  OrdersCancel --> PayRefund[Payment Service<br/>if SUCCEEDED: set REFUNDED, publish payment.refunded]
  OrdersCancel --> InvRel[Inventory Service<br/>if RESERVED: restore stock quantity]
  OrdersCancel --> NotifCancel[Notification Worker<br/>records ORDER_CANCELLED]
  PayRefund --> NotifRefund[Notification Worker<br/>records PAYMENT_REFUNDED]
```

### 3.5 Retry & Dead-Letter Flow

```mermaid
flowchart TD
  Arrive[Message arrives] --> Handle{Handler succeeds?}
  Handle -->|yes| Ack[channel.ack]
  Handle -->|no| Check{x-retry-count < 3?}
  Check -->|yes| Requeue[Delay + republish with x-retry-count++<br/>ack original]
  Requeue --> Arrive
  Check -->|no| DLQ[channel.nack requeue=false<br/>moves to fulfillment.events.dead]
  DLQ --> DlqConsumer[DlqConsumerService<br/>persists to dead_letter_messages]
```

---

## 4. NestJS Request & Application Lifecycle

### Request Pipeline Order
```text
Middleware (CorrelationIdMiddleware)
  → Guard (JwtAuthGuard)
    → Interceptor Inbound (LoggingInterceptor)
      → Pipe (ZodValidationPipe)
        → Controller Handler
      → Interceptor Outbound (LoggingInterceptor)
  → Exception Filter on error (GlobalExceptionFilter)
```

### Application Lifecycle Order
- **Startup**: `onModuleInit` → `onApplicationBootstrap`
- **Shutdown (`SIGINT` / `Ctrl+C` on Windows)**: `onModuleDestroy` → `beforeApplicationShutdown` → `onApplicationShutdown`

---

## 5. Verification Matrix (T-01 through T-10)

| Test ID | Scenario | Verification |
| :--- | :--- | :--- |
| **T-01** | `POST /api/orders` with valid body | Returns `201`; `orders` + `outbox` rows created atomically |
| **T-02** | `POST /api/orders` with invalid body | Returns `400`; zero `outbox` rows created |
| **T-03** | Protected endpoint without JWT | Returns `401`; `JwtAuthGuard` intercepts |
| **T-04** | Inventory consumes `order.created` | Stock decremented; `processed_events` row recorded |
| **T-05** | Duplicate `order.created` delivery | Stock unchanged; second delivery skipped |
| **T-06** | Insufficient stock | Compensation sets order status to `CANCELLED` |
| **T-07** | Shipment query timeout | `GET /api/orders/:id/shipment` returns `503` after 3s |
| **T-08** | Handler fails 3 consecutive retries | Message dead-lettered (`nack(msg, false, false)`) to DLQ |
| **T-09** | `SIGINT` shuts down worker | Complete shutdown hook sequence logged |
| **T-10** | Request lifecycle order | Logs emitted strictly in `Middleware → Guard → Interceptor-In → Pipe → Handler → Interceptor-Out` order |
