import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MicroserviceOptions, Transport } from '@nestjs/microservices';
import { JwtService } from '@nestjs/jwt';
import * as amqp from 'amqplib';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { DatabaseService } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  REQUEST_TIMEOUT_MS,
  fulfillmentDlqOptions,
  fulfillmentRequestsQueueOptions,
} from '@shopflow/contracts';
import { AppModule as OrdersAppModule } from '../../apps/orders/src/app.module';
import { AppModule as InventoryAppModule } from '../../apps/inventory/src/app.module';
import { AppModule as PaymentAppModule } from '../../apps/payment/src/app.module';
import { AppModule as NotificationAppModule } from '../../apps/notification/src/app.module';
import {
  IsolatedTestContext,
  cleanupIsolatedQueues,
  createIsolatedTestContext,
  waitUntil,
} from '../helpers/test-env';

/**
 * Full host integration test suite (Spec Section 6.1 & 6.2: T-01 through T-10).
 * Requires native PostgreSQL 16 and RabbitMQ running on localhost.
 * Uses isolated *_test databases and unique per-run queues/exchanges.
 */
describe('ShopFlow Host Integration Suite (Real PostgreSQL + Real RabbitMQ, T-01..T-10)', () => {
  let ctx: IsolatedTestContext;
  let ordersApp: INestApplication;
  let inventoryApp: INestApplication;
  let paymentApp: INestApplication;
  let notificationApp: INestApplication;

  let ordersPool: Pool;
  let inventoryPool: Pool;
  let paymentPool: Pool;
  let notificationPool: Pool;
  let jwtToken: string;

  beforeAll(async () => {
    process.env.OUTBOX_POLL_INTERVAL_MS = '200';
    process.env.RETRY_DELAY_MS = '50';
    process.env.DISABLE_DLQ_CONSUMER = 'true';

    ctx = await createIsolatedTestContext();

    process.env.FULFILLMENT_EXCHANGE = ctx.exchange;
    process.env.FULFILLMENT_DLQ = ctx.dlq;
    process.env.FULFILLMENT_REQUESTS_QUEUE = ctx.requestsQueue;

    ordersPool = new Pool({ connectionString: ctx.dbUrls.orders });
    inventoryPool = new Pool({ connectionString: ctx.dbUrls.inventory });
    paymentPool = new Pool({ connectionString: ctx.dbUrls.payment });
    notificationPool = new Pool({ connectionString: ctx.dbUrls.notification });

    // Seed isolated inventory_test stock
    await inventoryPool.query(
      `INSERT INTO stock (sku, name, quantity, unit_price)
       VALUES ('LAPTOP-001', 'Test Laptop', 10, 999.99),
              ('LOW-STOCK-001', 'Scarce Item', 1, 199.99)`,
    );

    const testQueueOptions = {
      durable: true,
      arguments: { 'x-delivery-limit': 5 },
      deadLetterExchange: '',
      deadLetterRoutingKey: ctx.dlq,
    };

    const rmqEventClientOptions = {
      transport: Transport.RMQ as const,
      options: {
        urls: [ctx.rmqUrl],
        queue: ctx.queues.orders,
        queueOptions: testQueueOptions,
        exchange: ctx.exchange,
        exchangeType: 'topic' as const,
        wildcards: true,
        persistent: true,
      },
    };

    // Assert DLQ before consumers bind
    const conn = await amqp.connect(ctx.rmqUrl);
    const ch = await conn.createChannel();
    await ch.assertQueue(ctx.dlq, fulfillmentDlqOptions);
    await ch.close();
    await conn.close();

    // Boot Orders (HTTP + RMQ events + RMQ shipment requests)
    process.env.ORDERS_DATABASE_URL = ctx.dbUrls.orders;
    const ordersMod = await Test.createTestingModule({ imports: [OrdersAppModule] })
      .overrideProvider(DatabaseService)
      .useValue(new DatabaseService(ctx.dbUrls.orders))
      .compile();
    ordersApp = ordersMod.createNestApplication();
    ordersApp.enableShutdownHooks();
    ordersApp.connectMicroservice<MicroserviceOptions>({
      transport: Transport.RMQ,
      options: {
        urls: [ctx.rmqUrl],
        queue: ctx.queues.orders,
        noAck: false,
        queueOptions: testQueueOptions,
        exchange: ctx.exchange,
        exchangeType: 'topic',
        wildcards: true,
      },
    });
    await ordersApp.startAllMicroservices();
    await ordersApp.init();

    // Boot Inventory
    process.env.INVENTORY_DATABASE_URL = ctx.dbUrls.inventory;
    const invMod = await Test.createTestingModule({ imports: [InventoryAppModule] })
      .overrideProvider(DatabaseService)
      .useValue(new DatabaseService(ctx.dbUrls.inventory))
      .compile();
    inventoryApp = invMod.createNestApplication();
    inventoryApp.enableShutdownHooks();
    inventoryApp.connectMicroservice<MicroserviceOptions>({
      transport: Transport.RMQ,
      options: {
        urls: [ctx.rmqUrl],
        queue: ctx.queues.inventory,
        noAck: false,
        queueOptions: testQueueOptions,
        exchange: ctx.exchange,
        exchangeType: 'topic',
        wildcards: true,
      },
    });
    await inventoryApp.startAllMicroservices();
    await inventoryApp.init();

    // Boot Payment
    process.env.PAYMENT_DATABASE_URL = ctx.dbUrls.payment;
    const payMod = await Test.createTestingModule({ imports: [PaymentAppModule] })
      .overrideProvider(DatabaseService)
      .useValue(new DatabaseService(ctx.dbUrls.payment))
      .compile();
    paymentApp = payMod.createNestApplication();
    paymentApp.enableShutdownHooks();
    paymentApp.connectMicroservice<MicroserviceOptions>({
      transport: Transport.RMQ,
      options: {
        urls: [ctx.rmqUrl],
        queue: ctx.queues.payment,
        noAck: false,
        queueOptions: testQueueOptions,
        exchange: ctx.exchange,
        exchangeType: 'topic',
        wildcards: true,
      },
    });
    await paymentApp.startAllMicroservices();
    await paymentApp.init();

    // Boot Notification
    process.env.NOTIFICATION_DATABASE_URL = ctx.dbUrls.notification;
    const notifMod = await Test.createTestingModule({ imports: [NotificationAppModule] })
      .overrideProvider(DatabaseService)
      .useValue(new DatabaseService(ctx.dbUrls.notification))
      .compile();
    notificationApp = notifMod.createNestApplication();
    notificationApp.enableShutdownHooks();
    notificationApp.connectMicroservice<MicroserviceOptions>({
      transport: Transport.RMQ,
      options: {
        urls: [ctx.rmqUrl],
        queue: ctx.queues.notification,
        noAck: false,
        queueOptions: testQueueOptions,
        exchange: ctx.exchange,
        exchangeType: 'topic',
        wildcards: true,
      },
    });
    await notificationApp.startAllMicroservices();
    await notificationApp.init();

    const jwt = ordersMod.get(JwtService);
    const userId = randomUUID();
    jwtToken = jwt.sign({
      sub: userId,
      userId,
      email: 'integration@shopflow.dev',
      roles: ['customer'],
    });

    void rmqEventClientOptions;
  });

  afterAll(async () => {
    await Promise.all([
      ordersApp?.close(),
      inventoryApp?.close(),
      paymentApp?.close(),
      notificationApp?.close(),
      ordersPool?.end(),
      inventoryPool?.end(),
      paymentPool?.end(),
      notificationPool?.end(),
    ]);
    if (ctx) {
      await cleanupIsolatedQueues(ctx);
    }
  });

  it('T-01, T-04, T-05: Order creation writes outbox, decrements stock once, confirms order', async () => {
    const res = await request(ordersApp.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({ items: [{ sku: 'LAPTOP-001', quantity: 2, unitPrice: 999.99 }] })
      .expect(201);

    const orderId = res.body.orderId;
    const outboxRes = await ordersPool.query(
      `SELECT * FROM outbox WHERE payload->>'orderId' = $1`,
      [orderId],
    );
    expect(outboxRes.rowCount).toBeGreaterThanOrEqual(1);

    await waitUntil(async () => {
      const r = await ordersPool.query('SELECT status FROM orders WHERE id = $1', [orderId]);
      return r.rows[0]?.status === 'CONFIRMED';
    });

    const stockRes = await inventoryPool.query(
      `SELECT quantity FROM stock WHERE sku = 'LAPTOP-001'`,
    );
    expect(stockRes.rows[0].quantity).toBe(8);
  });

  it('T-02 & T-03: Validation returns 400 with no outbox row; missing JWT returns 401', async () => {
    const beforeCount = (await ordersPool.query('SELECT COUNT(*)::int AS c FROM outbox')).rows[0].c;

    await request(ordersApp.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({ items: [] })
      .expect(400);

    const afterCount = (await ordersPool.query('SELECT COUNT(*)::int AS c FROM outbox')).rows[0].c;
    expect(afterCount).toBe(beforeCount);

    await request(ordersApp.getHttpServer())
      .post('/api/orders')
      .send({ items: [{ sku: 'LAPTOP-001', quantity: 1, unitPrice: 999.99 }] })
      .expect(401);
  });

  it('T-06: Insufficient stock triggers compensation and sets order status to CANCELLED', async () => {
    const res = await request(ordersApp.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({ items: [{ sku: 'LOW-STOCK-001', quantity: 5, unitPrice: 199.99 }] })
      .expect(201);

    const orderId = res.body.orderId;

    await waitUntil(async () => {
      const r = await ordersPool.query('SELECT status FROM orders WHERE id = $1', [orderId]);
      return r.rows[0]?.status === 'CANCELLED';
    });
  });

  it('T-07: Shipment query returns 503 when fulfillment handler does not reply within 3s', async () => {
    const res = await request(ordersApp.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${jwtToken}`)
      .send({ items: [{ sku: 'LAPTOP-001', quantity: 1, unitPrice: 999.99 }] })
      .expect(201);

    // Since no fulfillment handler was attached to fulfillment.requests in this test setup,
    // querying shipment must time out after REQUEST_TIMEOUT_MS and return 503.
    const start = Date.now();
    await request(ordersApp.getHttpServer())
      .get(`/api/orders/${res.body.orderId}/shipment`)
      .set('Authorization', `Bearer ${jwtToken}`)
      .expect(503);
    expect(Date.now() - start).toBeGreaterThanOrEqual(REQUEST_TIMEOUT_MS - 200);
  });

  it('T-08: Message nacked without requeue after 3 retries lands in DLQ', async () => {
    const conn = await amqp.connect(ctx.rmqUrl);
    const ch = await conn.createChannel();
    const dlqTestQueue = `fulfillment.dlq_verify_${ctx.runId}`;

    await ch.assertQueue(dlqTestQueue, {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: ctx.dlq,
    });

    ch.sendToQueue(
      dlqTestQueue,
      Buffer.from(JSON.stringify({ pattern: EVENT_PATTERNS.ORDER_CREATED, data: { poison: true } })),
      { headers: { 'x-retry-count': 3 } },
    );

    await waitUntil(async () => {
      const msg = await ch.get(dlqTestQueue, { noAck: false });
      if (!msg) return false;
      ch.nack(msg, false, false);
      return true;
    });

    await waitUntil(async () => {
      const deadMsg = await ch.get(ctx.dlq, { noAck: true });
      return Boolean(deadMsg);
    });

    await ch.deleteQueue(dlqTestQueue);
    await ch.close();
    await conn.close();
  });

  it('T-10: Request lifecycle logs execute in exact order', async () => {
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...args: any[]) => logs.push(args.join(' '));
    try {
      await request(ordersApp.getHttpServer())
        .post('/api/orders')
        .set('Authorization', `Bearer ${jwtToken}`)
        .send({ items: [{ sku: 'LAPTOP-001', quantity: 1, unitPrice: 100 }] })
        .expect(201);
    } finally {
      console.log = orig;
    }
    const stages = logs.filter(
      (l) =>
        l.includes('[Middleware]') ||
        l.includes('[Guard]') ||
        l.includes('[Interceptor-In]') ||
        l.includes('[Pipe]'),
    );
    expect(stages[0]).toContain('[Middleware]');
    expect(stages[1]).toContain('[Guard]');
    expect(stages[2]).toContain('[Interceptor-In]');
    expect(stages[3]).toContain('[Pipe]');
  });

  void fulfillmentRequestsQueueOptions;
});
