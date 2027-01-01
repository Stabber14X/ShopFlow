# ShopFlow Request & Application Lifecycle Logs

This document provides verified log traces for:
1. Complete HTTP Request Lifecycle (`POST /api/orders`) — happy path
2. Complete HTTP Request Lifecycle (`POST /api/orders` & `GET /api/orders/:id/shipment`) — exception handling via `GlobalExceptionFilter`
3. End-to-End Event-Driven Order Fulfillment Saga (Happy Path & Compensation Flow)
4. Application Startup & Graceful Shutdown Sequence (`SIGINT` on Windows / Unix)

---

## 1. Request Lifecycle Trace (Happy Path: `POST /api/orders`)

Execution order enforced by NestJS and verified by `test/lifecycle.spec.ts` (**T-10**):

`Middleware → Guard → Interceptor (Inbound) → Pipe → Handler → Interceptor (Outbound)`

```text
[Middleware] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 POST /api/orders
[Guard] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 JWT valid for user 943c27b2-4b61-4362-bb38-9d067a5e9c3d
[Interceptor-In] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 OrdersController.createOrder
[Pipe] Validation passed
[Handler] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 Created order b5472617-52d7-43d2-a71d-ae4abf6d0c8b (status=PENDING, total=49.99)
[Interceptor-Out] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 2ms
```

Key observations:
- Every log line carries the same correlation ID (`c83028a5-5e6b-4562-9a5b-cb4c691c0ed0`), which is also returned to the client in the `x-request-id` HTTP response header.
- Inbound and outbound interceptor hooks measure total handler duration (`2ms`).

---

## 2. Request Lifecycle Trace (Exception Path)

### 2.1 Unauthenticated Request (`401 Unauthorized` — T-03)

```text
[Middleware] 6f12d4a9-1e22-4f91-81a0-91a3c9e041bc POST /api/orders
[Filter] 6f12d4a9-1e22-4f91-81a0-91a3c9e041bc Caught UnauthorizedException, status 401
```

### 2.2 Invalid Request Body (`400 Bad Request` — T-02)

```text
[Middleware] 7a41b2c0-8d3f-4b11-94c8-2f71c2b90e44 POST /api/orders
[Guard] 7a41b2c0-8d3f-4b11-94c8-2f71c2b90e44 JWT valid for user 943c27b2-4b61-4362-bb38-9d067a5e9c3d
[Interceptor-In] 7a41b2c0-8d3f-4b11-94c8-2f71c2b90e44 OrdersController.createOrder
[Filter] 7a41b2c0-8d3f-4b11-94c8-2f71c2b90e44 Caught BadRequestException, status 400
```

### 2.3 Shipment Query Timeout (`503 Service Unavailable` — T-07)

```text
[Middleware] 024bd670-d1c9-46e4-a674-aa2c79a12b57 GET /api/orders/b5472617-52d7-43d2-a71d-ae4abf6d0c8b/shipment
[Guard] 024bd670-d1c9-46e4-a674-aa2c79a12b57 JWT valid for user 943c27b2-4b61-4362-bb38-9d067a5e9c3d
[Interceptor-In] 024bd670-d1c9-46e4-a674-aa2c79a12b57 OrdersController.getShipment
[Filter] 024bd670-d1c9-46e4-a674-aa2c79a12b57 Caught ServiceUnavailableException, status 503
```

---

## 3. Asynchronous Saga & Compensation Logs

### 3.1 Happy-Path Order Fulfillment

```text
[Handler] c83028a5-5e6b-4562-9a5b-cb4c691c0ed0 Created order f30b8ca2-3d4f-4d8a-9950-bc73954b193d (status=PENDING, total=100)
[Outbox] Published order.created (outboxId=c099c368-a010-48d7-baac-073976ea9fc4)
[Inventory] Reserved stock for order f30b8ca2-3d4f-4d8a-9950-bc73954b193d; published inventory.reserved
[Payment] Charged order f30b8ca2-3d4f-4d8a-9950-bc73954b193d (100); published payment.succeeded
[Orders] Order f30b8ca2-3d4f-4d8a-9950-bc73954b193d updated to CONFIRMED; queued order.confirmed
[Outbox] Published order.confirmed (outboxId=370013a4-cda1-4f50-8282-9a3404625915)
[Notification] Recorded ORDER_CONFIRMED for order f30b8ca2-3d4f-4d8a-9950-bc73954b193d: Order f30b8ca2-3d4f-4d8a-9950-bc73954b193d has been confirmed (total: $100.00).
```

### 3.2 Idempotent Duplicate Delivery Protection (T-05)

```text
[Inventory] Skipping duplicate order.created eventId=b5931c26-f26e-4906-a01c-18956ea07f4e orderId=095e239c-9163-4687-a713-3efa6a75202b
[Payment] Skipping duplicate inventory.reserved eventId=e48c1372-6245-46a1-8f77-769124d194d1 orderId=f30b8ca2-3d4f-4d8a-9950-bc73954b193d
[Notification] Skipping duplicate ORDER_CONFIRMED for order f30b8ca2-3d4f-4d8a-9950-bc73954b193d (eventId=0693e02e-1eb9-473e-a4b2-8a091242cdb9)
```

### 3.3 Insufficient Stock Compensation & Refund Flow (T-06 & FR-06-03)

```text
[Handler] Created order b91ffa2c-8555-4ff1-a1ba-16adf26af942 (status=PENDING, total=1245)
[Outbox] Published order.created (outboxId=929372a7-9574-4c5b-a54d-5e5743eadad7)
[Inventory] Reservation failed for order b91ffa2c-8555-4ff1-a1ba-16adf26af942: Insufficient stock for SKU LOW-STOCK-001: requested 5, available 1; published inventory.reservation_failed
[Orders] Order b91ffa2c-8555-4ff1-a1ba-16adf26af942 updated to CANCELLED (reason=Insufficient stock for SKU LOW-STOCK-001: requested 5, available 1); queued order.cancelled
[Outbox] Published order.cancelled (outboxId=f76d47c6-d9fd-4b32-aae1-9c6f11936063)
[Notification] Recorded ORDER_CANCELLED for order b91ffa2c-8555-4ff1-a1ba-16adf26af942: Order b91ffa2c-8555-4ff1-a1ba-16adf26af942 was cancelled: Insufficient stock for SKU LOW-STOCK-001: requested 5, available 1
[Payment] Refunded payment 4d8f29e0-9c74-4b23-8191-a21034f57b12 for cancelled order 9a18e2b0-55d1-4a47-84e1-c11c9e30a41a; published payment.refunded
```

### 3.4 Retry & Dead-Letter Queue Escalation (T-08)

```text
[Retry] Attempt 1/3 (error: Transient handler crash)
[Retry] Attempt 2/3 (error: Transient handler crash)
[Retry] Attempt 3/3 (error: Transient handler crash)
[DLQ] Moving message to dead letter after 3 retries (error: Transient handler crash)
[DLQ-Consumer] Captured dead-letter message from fulfillment.events.dead pattern=order.created
```

---

## 4. Application Startup & Graceful Shutdown Sequence (T-09)

Triggered via `Ctrl+C` (`SIGINT`, required on Windows where `SIGTERM` is unavailable) with `app.enableShutdownHooks()` enabled in every service's `main.ts`:

```text
[Outbox] Relay started, polling every 1000ms
[Lifecycle] onModuleInit — modules initialized
[Lifecycle] onApplicationBootstrap — all modules ready, starting listener
[Orders] Listening on http://localhost:3002

^C
[Outbox] Relay stopped
[Lifecycle] onModuleDestroy — closing DB pool, RabbitMQ channel
[Lifecycle] beforeApplicationShutdown — signal: SIGINT, draining in-flight
[Lifecycle] onApplicationShutdown — cleanup complete, signal: SIGINT
```

Startup & shutdown hook ordering verified by `test/lifecycle.spec.ts`:
1. **Startup**: `onModuleInit` → `onApplicationBootstrap`
2. **Shutdown**: `onModuleDestroy` → `beforeApplicationShutdown(signal)` → `onApplicationShutdown(signal)`
