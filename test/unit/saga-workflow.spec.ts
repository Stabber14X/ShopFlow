import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { lastValueFrom, of, throwError } from 'rxjs';
import { IdempotencyService, RetryInterceptor } from '@shopflow/common';
import { EVENT_PATTERNS } from '@shopflow/contracts';
import { AuthService } from '../../apps/auth/src/auth/auth.service';
import { InventoryService } from '../../apps/inventory/src/inventory/inventory.service';
import { PaymentService } from '../../apps/payment/src/payment/payment.service';
import { OrdersService } from '../../apps/orders/src/orders/orders.service';
import { OutboxRelay } from '../../apps/orders/src/outbox/outbox.relay';
import { NotificationService } from '../../apps/notification/src/notification/notification.service';

/**
 * Lightweight in-memory SQL store for isolated unit tests of each service's
 * transactional saga logic, idempotency, outbox relay, and retry/DLQ flow.
 */
class MockServiceDb {
  public users: any[] = [];
  public orders: any[] = [];
  public outbox: any[] = [];
  public stock: Map<string, any> = new Map();
  public reservations: any[] = [];
  public payments: any[] = [];
  public notifications: any[] = [];
  public processedEvents: Set<string> = new Set();

  async query(text: string, params: any[] = []) {
    const sql = text.replace(/\s+/g, ' ').trim();

    // Idempotency
    if (sql.startsWith('SELECT 1 FROM processed_events')) {
      const key = `${params[0]}::${params[1]}`;
      return { rows: this.processedEvents.has(key) ? [{ '?column?': 1 }] : [], rowCount: this.processedEvents.has(key) ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO processed_events')) {
      const key = `${params[0]}::${params[1]}`;
      this.processedEvents.add(key);
      return { rows: [], rowCount: 1 };
    }

    // Users
    if (sql.startsWith('SELECT id FROM users WHERE email = $1') || sql.startsWith('SELECT id, email, password_hash, roles FROM users WHERE email = $1')) {
      const rows = this.users.filter((u) => u.email === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO users')) {
      const row = { id: randomUUID(), email: params[0], password_hash: params[1], roles: params[2], created_at: new Date() };
      this.users.push(row);
      return { rows: [row], rowCount: 1 };
    }

    // Stock & Reservations
    if (sql.startsWith('SELECT 1 FROM reservations WHERE order_id = $1')) {
      const exists = this.reservations.some((r) => r.order_id === params[0]);
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (sql.startsWith('SELECT sku, name, quantity, unit_price FROM stock WHERE sku = ANY')) {
      const skus: string[] = params[0];
      const rows = skus.map((s) => this.stock.get(s)).filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('UPDATE stock SET quantity = quantity - $1')) {
      const row = this.stock.get(params[1]);
      if (row) row.quantity -= params[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE stock SET quantity = quantity + $1')) {
      const row = this.stock.get(params[1]);
      if (row) row.quantity += params[0];
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO reservations')) {
      this.reservations.push({ order_id: params[0], sku: params[1], quantity: params[2], status: 'RESERVED' });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT sku, quantity FROM reservations')) {
      const rows = this.reservations.filter((r) => r.order_id === params[0] && r.status === 'RESERVED');
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith("UPDATE reservations SET status = 'RELEASED'")) {
      this.reservations
        .filter((r) => r.order_id === params[0] && r.status === 'RESERVED')
        .forEach((r) => (r.status = 'RELEASED'));
      return { rows: [], rowCount: 1 };
    }

    // Payments
    if (sql.startsWith('SELECT * FROM payments WHERE order_id = $1')) {
      const rows = this.payments.filter((p) => p.order_id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO payments') && sql.includes("'SUCCEEDED'")) {
      const row = { id: randomUUID(), order_id: params[0], user_id: params[1], amount: params[2], status: 'SUCCEEDED', failure_reason: null, created_at: new Date(), updated_at: new Date() };
      this.payments.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO payments') && sql.includes("'FAILED'")) {
      const row = { id: randomUUID(), order_id: params[0], user_id: params[1], amount: params[2], status: 'FAILED', failure_reason: params[3], created_at: new Date(), updated_at: new Date() };
      this.payments.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith("UPDATE payments SET status = 'REFUNDED'")) {
      const p = this.payments.find((x) => x.id === params[0]);
      if (p) p.status = 'REFUNDED';
      return { rows: [], rowCount: p ? 1 : 0 };
    }

    // Orders & Outbox
    if (sql.startsWith('INSERT INTO orders')) {
      const row = { id: randomUUID(), user_id: params[0], status: 'PENDING', items: JSON.parse(params[1]), total: params[2], cancel_reason: null, created_at: new Date(), updated_at: new Date() };
      this.orders.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('SELECT * FROM orders WHERE id = $1')) {
      const rows = this.orders.filter((o) => o.id === params[0]);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith("UPDATE orders SET status = 'CONFIRMED'")) {
      const o = this.orders.find((x) => x.id === params[0]);
      if (o) o.status = 'CONFIRMED';
      return { rows: [], rowCount: o ? 1 : 0 };
    }
    if (sql.startsWith("UPDATE orders SET status = 'CANCELLED'")) {
      const o = this.orders.find((x) => x.id === params[0]);
      if (o) {
        o.status = 'CANCELLED';
        o.cancel_reason = params[1];
      }
      return { rows: [], rowCount: o ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO outbox')) {
      const row = { id: randomUUID(), event_type: params[0], payload: JSON.parse(params[1]), created_at: new Date(), published_at: null, retry_count: 0 };
      this.outbox.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('SELECT * FROM outbox WHERE published_at IS NULL')) {
      const rows = this.outbox.filter((e) => !e.published_at);
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('UPDATE outbox SET published_at = NOW()')) {
      const item = this.outbox.find((e) => e.id === params[0]);
      if (item) item.published_at = new Date();
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE outbox SET retry_count = retry_count + 1')) {
      const item = this.outbox.find((e) => e.id === params[0]);
      if (item) item.retry_count += 1;
      return { rows: [], rowCount: 1 };
    }

    // Notifications
    if (sql.startsWith('INSERT INTO notifications')) {
      const dup = this.notifications.some((n) => n.order_id === params[0] && n.type === params[2]);
      if (dup) return { rows: [], rowCount: 0 };
      const row = { id: randomUUID(), order_id: params[0], user_id: params[1], type: params[2], message: params[3], correlation_id: params[4], created_at: new Date() };
      this.notifications.push(row);
      return { rows: [row], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  }

  async transaction<T>(fn: (tx: { query: MockServiceDb['query'] }) => Promise<T>): Promise<T> {
    return fn({ query: this.query.bind(this) });
  }
}

describe('ShopFlow Saga, Auth, Outbox, Idempotency, Compensation & DLQ (FR-01..06, T-04..T-08)', () => {
  it('FR-01: registers user, returns 24h JWT with claims, and validates login credentials', async () => {
    const authDb = new MockServiceDb();
    const jwtService = new JwtService({ secret: 'test-secret', signOptions: { expiresIn: '24h' } });
    const authService = new AuthService(authDb as any, jwtService);

    const reg = await authService.register({ email: 'buyer@shopflow.dev', password: 'Password123!' });
    expect(reg.userId).toBeDefined();
    expect(reg.accessToken).toBeDefined();

    const claims = jwtService.verify(reg.accessToken);
    expect(claims.userId).toBe(reg.userId);
    expect(claims.email).toBe('buyer@shopflow.dev');
    expect(claims.roles).toEqual(['customer']);
    expect(claims.exp - claims.iat).toBe(24 * 60 * 60);

    const login = await authService.login({ email: 'buyer@shopflow.dev', password: 'Password123!' });
    expect(login.userId).toBe(reg.userId);

    await expect(
      authService.login({ email: 'buyer@shopflow.dev', password: 'WrongPassword' }),
    ).rejects.toThrow('Invalid email or password');
  });

  it('T-04 & T-05: Inventory decrements stock once and ignores duplicate order.created deliveries', async () => {
    const invDb = new MockServiceDb();
    invDb.stock.set('LAPTOP-001', { sku: 'LAPTOP-001', name: 'Laptop', quantity: 10, unit_price: 1000 });
    const emit = jest.fn().mockReturnValue(of(true));
    const inventoryService = new InventoryService(
      invDb as any,
      new IdempotencyService(invDb as any),
      { emit } as any,
    );

    const event = {
      eventId: randomUUID(),
      orderId: randomUUID(),
      userId: randomUUID(),
      items: [{ sku: 'LAPTOP-001', quantity: 3, unitPrice: 1000 }],
      total: 3000,
      occurredAt: new Date().toISOString(),
    };

    const first = await inventoryService.handleOrderCreated(event);
    expect(first.status).toBe('RESERVED');
    expect(invDb.stock.get('LAPTOP-001').quantity).toBe(7);
    expect(invDb.processedEvents.has(`${event.eventId}::inventory`)).toBe(true);
    expect(emit).toHaveBeenCalledWith(EVENT_PATTERNS.INVENTORY_RESERVED, expect.objectContaining({ orderId: event.orderId }));

    // Re-deliver exact same event (T-05)
    const second = await inventoryService.handleOrderCreated(event);
    expect(second.status).toBe('DUPLICATE');
    expect(invDb.stock.get('LAPTOP-001').quantity).toBe(7);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('Happy Path Saga: Orders -> Outbox -> Inventory -> Payment -> Orders(CONFIRMED) -> Notification', async () => {
    const ordersDb = new MockServiceDb();
    const invDb = new MockServiceDb();
    const payDb = new MockServiceDb();
    const notifDb = new MockServiceDb();

    invDb.stock.set('MOUSE-001', { sku: 'MOUSE-001', name: 'Mouse', quantity: 20, unit_price: 50 });

    const emitted: Array<{ pattern: string; payload: any }> = [];
    const bus = {
      emit: jest.fn((pattern: string, payload: any) => {
        emitted.push({ pattern, payload });
        return of(true);
      }),
    };

    const outboxRelay = new OutboxRelay(ordersDb as any, bus as any);
    const ordersService = new OrdersService(
      ordersDb as any,
      new IdempotencyService(ordersDb as any),
      outboxRelay,
      { send: jest.fn() } as any,
    );
    const inventoryService = new InventoryService(invDb as any, new IdempotencyService(invDb as any), bus as any);
    const paymentService = new PaymentService(payDb as any, new IdempotencyService(payDb as any), bus as any);
    const notificationService = new NotificationService(notifDb as any, new IdempotencyService(notifDb as any));

    process.env.DISABLE_OUTBOX_RELAY = 'true';
    const order = await ordersService.createOrder(randomUUID(), [{ sku: 'MOUSE-001', quantity: 2, unitPrice: 50 }]);
    expect(order.status).toBe('PENDING');

    // Outbox publishes order.created
    await outboxRelay.poll();
    const orderCreated = emitted.find((e) => e.pattern === EVENT_PATTERNS.ORDER_CREATED)!.payload;

    // Inventory reserves stock & emits inventory.reserved
    await inventoryService.handleOrderCreated(orderCreated);
    const invReserved = emitted.find((e) => e.pattern === EVENT_PATTERNS.INVENTORY_RESERVED)!.payload;

    // Payment charges & emits payment.succeeded (idempotent on duplicate)
    await paymentService.handleInventoryReserved(invReserved);
    await paymentService.handleInventoryReserved(invReserved);
    expect(payDb.payments).toHaveLength(1);
    const paySucceeded = emitted.find((e) => e.pattern === EVENT_PATTERNS.PAYMENT_SUCCEEDED)!.payload;

    // Orders confirms & outbox emits order.confirmed
    await ordersService.handlePaymentSucceeded(paySucceeded);
    await outboxRelay.poll();
    expect(ordersDb.orders[0].status).toBe('CONFIRMED');
    const orderConfirmed = emitted.find((e) => e.pattern === EVENT_PATTERNS.ORDER_CONFIRMED)!.payload;

    // Notification records confirmation once (idempotent on duplicate)
    await notificationService.handleOrderConfirmed(orderConfirmed);
    await notificationService.handleOrderConfirmed(orderConfirmed);
    expect(notifDb.notifications).toHaveLength(1);
    expect(notifDb.notifications[0].type).toBe('ORDER_CONFIRMED');
    delete process.env.DISABLE_OUTBOX_RELAY;
  });

  it('T-06 & FR-06-03: Insufficient stock cancels order; charged payment is refunded on cancellation', async () => {
    const ordersDb = new MockServiceDb();
    const invDb = new MockServiceDb();
    const payDb = new MockServiceDb();
    const notifDb = new MockServiceDb();

    invDb.stock.set('LOW-STOCK-001', { sku: 'LOW-STOCK-001', name: 'Dock', quantity: 1, unit_price: 249 });

    const emitted: Array<{ pattern: string; payload: any }> = [];
    const bus = {
      emit: jest.fn((pattern: string, payload: any) => {
        emitted.push({ pattern, payload });
        return of(true);
      }),
    };

    process.env.DISABLE_OUTBOX_RELAY = 'true';
    const outboxRelay = new OutboxRelay(ordersDb as any, bus as any);
    const ordersService = new OrdersService(ordersDb as any, new IdempotencyService(ordersDb as any), outboxRelay, { send: jest.fn() } as any);
    const inventoryService = new InventoryService(invDb as any, new IdempotencyService(invDb as any), bus as any);
    const paymentService = new PaymentService(payDb as any, new IdempotencyService(payDb as any), bus as any);
    const notificationService = new NotificationService(notifDb as any, new IdempotencyService(notifDb as any));

    const userId = randomUUID();
    const order = await ordersService.createOrder(userId, [{ sku: 'LOW-STOCK-001', quantity: 5, unitPrice: 249 }]);
    await outboxRelay.poll();
    const orderCreated = emitted.find((e) => e.pattern === EVENT_PATTERNS.ORDER_CREATED)!.payload;

    // Insufficient stock -> inventory.reservation_failed
    const res = await inventoryService.handleOrderCreated(orderCreated);
    expect(res.status).toBe('FAILED');
    expect(invDb.stock.get('LOW-STOCK-001').quantity).toBe(1);

    const failedEvent = emitted.find((e) => e.pattern === EVENT_PATTERNS.INVENTORY_RESERVATION_FAILED)!.payload;
    await ordersService.handleOrderCancellation(failedEvent);
    await outboxRelay.poll();

    expect(ordersDb.orders[0].status).toBe('CANCELLED');
    const cancelledEvent = emitted.find((e) => e.pattern === EVENT_PATTERNS.ORDER_CANCELLED)!.payload;

    await notificationService.handleOrderCancelled(cancelledEvent);
    expect(notifDb.notifications).toHaveLength(1);
    expect(notifDb.notifications[0].type).toBe('ORDER_CANCELLED');

    // Also verify FR-06-03: if payment was already SUCCEEDED for an order that gets cancelled -> refund!
    const preChargedOrderId = randomUUID();
    payDb.payments.push({
      id: randomUUID(),
      order_id: preChargedOrderId,
      user_id: userId,
      amount: 500,
      status: 'SUCCEEDED',
      failure_reason: null,
    });

    const didRefund = await paymentService.handleOrderCancelled({
      eventId: randomUUID(),
      orderId: preChargedOrderId,
      userId,
      reason: 'Late cancellation',
      occurredAt: new Date().toISOString(),
    });
    expect(didRefund).toBe(true);
    expect(payDb.payments[0].status).toBe('REFUNDED');
    expect(emitted.some((e) => e.pattern === EVENT_PATTERNS.PAYMENT_REFUNDED)).toBe(true);
    delete process.env.DISABLE_OUTBOX_RELAY;
  });

  it('NFR-01-01: Outbox retains event while broker is down and publishes once broker recovers', async () => {
    const ordersDb = new MockServiceDb();
    let brokerUp = false;
    const broker = {
      emit: jest.fn(() =>
        brokerUp ? of(true) : throwError(() => new Error('Broker connection refused')),
      ),
    };

    const relay = new OutboxRelay(ordersDb as any, broker as any);
    await ordersDb.query('INSERT INTO outbox (event_type, payload) VALUES ($1, $2)', [
      EVENT_PATTERNS.ORDER_CREATED,
      JSON.stringify({ eventId: randomUUID(), orderId: randomUUID() }),
    ]);

    // Poll while broker is down
    const firstPublished = await relay.poll();
    expect(firstPublished).toBe(0);
    expect(ordersDb.outbox[0].published_at).toBeNull();
    expect(ordersDb.outbox[0].retry_count).toBe(1);

    // Broker recovers -> poll publishes the event
    brokerUp = true;
    const secondPublished = await relay.poll();
    expect(secondPublished).toBe(1);
    expect(ordersDb.outbox[0].published_at).not.toBeNull();
  });

  it('T-08: RetryInterceptor retries 3 times with incremented x-retry-count, then nacks to DLQ', async () => {
    const interceptor = new RetryInterceptor({
      maxRetries: 3,
      retryDelayMs: 5,
      queueName: 'fulfillment.events.inventory',
    });

    const sentToQueue: any[] = [];
    const acked: any[] = [];
    const nacked: Array<{ msg: any; allUpTo: boolean; requeue: boolean }> = [];

    const channel = {
      sendToQueue: (queue: string, content: Buffer, props: any) =>
        sentToQueue.push({ queue, content, props }),
      ack: (msg: any) => acked.push(msg),
      nack: (msg: any, allUpTo: boolean, requeue: boolean) =>
        nacked.push({ msg, allUpTo, requeue }),
    };

    const runWithRetryHeader = async (retryCount: number) => {
      const message = {
        content: Buffer.from(JSON.stringify({ pattern: 'order.created', data: { test: true } })),
        properties: { headers: retryCount > 0 ? { 'x-retry-count': retryCount } : {} },
        fields: { routingKey: 'order.created' },
      };
      const ctx = {
        getType: () => 'rpc',
        switchToRpc: () => ({
          getContext: () => ({
            getMessage: () => message,
            getChannelRef: () => channel,
          }),
        }),
      } as any;

      await lastValueFrom(
        interceptor.intercept(ctx, {
          handle: () => throwError(() => new Error('Transient handler crash')),
        }),
        { defaultValue: undefined },
      );
    };

    await runWithRetryHeader(0); // Retry 1/3
    await runWithRetryHeader(1); // Retry 2/3
    await runWithRetryHeader(2); // Retry 3/3
    await runWithRetryHeader(3); // Exhausted -> DLQ

    expect(sentToQueue).toHaveLength(3);
    expect(sentToQueue.map((s) => s.props.headers['x-retry-count'])).toEqual([1, 2, 3]);
    expect(acked).toHaveLength(3);
    expect(nacked).toHaveLength(1);
    expect(nacked[0].requeue).toBe(false); // Dead-lettered!
  });
});
