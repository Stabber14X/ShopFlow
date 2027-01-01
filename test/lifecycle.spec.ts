import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import { NEVER, of } from 'rxjs';
import request from 'supertest';
import { DatabaseService } from '@shopflow/common';
import { AppModule } from '../apps/orders/src/app.module';

class InMemoryOrdersDb {
  public orders: Array<Record<string, any>> = [];
  public outbox: Array<Record<string, any>> = [];
  public processedEvents: Array<{ event_id: string; consumer: string }> = [];

  async query(text: string, params: any[] = []) {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('INSERT INTO orders')) {
      const row = {
        id: randomUUID(),
        user_id: params[0],
        status: 'PENDING',
        items: JSON.parse(params[1]),
        total: params[2],
        cancel_reason: null,
        created_at: new Date(),
        updated_at: new Date(),
      };
      this.orders.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO outbox')) {
      const row = {
        id: randomUUID(),
        event_type: params[0],
        payload: JSON.parse(params[1]),
        created_at: new Date(),
        published_at: null,
        retry_count: 0,
      };
      this.outbox.push(row);
      return { rows: [row], rowCount: 1 };
    }

    if (sql.startsWith('SELECT * FROM orders WHERE id = $1')) {
      const found = this.orders.filter((o) => o.id === params[0]);
      return { rows: found, rowCount: found.length };
    }

    if (sql.startsWith('SELECT * FROM outbox WHERE published_at IS NULL')) {
      const unpublished = this.outbox.filter((e) => !e.published_at);
      return { rows: unpublished, rowCount: unpublished.length };
    }

    if (sql.startsWith('UPDATE outbox SET published_at = NOW()')) {
      const item = this.outbox.find((e) => e.id === params[0]);
      if (item) item.published_at = new Date();
      return { rows: [], rowCount: item ? 1 : 0 };
    }

    if (sql === 'SELECT 1') {
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }

    return { rows: [], rowCount: 0 };
  }

  async transaction<T>(fn: (tx: { query: InMemoryOrdersDb['query'] }) => Promise<T>): Promise<T> {
    return fn({ query: this.query.bind(this) });
  }

  async isHealthy(): Promise<boolean> {
    return true;
  }

  async onModuleDestroy(): Promise<void> {}
}

describe('Orders HTTP & Request/Application Lifecycle (T-01, T-02, T-03, T-07, T-09, T-10)', () => {
  let app: INestApplication;
  let db: InMemoryOrdersDb;
  let jwtService: JwtService;
  let validToken: string;
  let mockRequestsClient: { send: jest.Mock };

  beforeEach(async () => {
    process.env.DISABLE_OUTBOX_RELAY = 'true';
    process.env.SHIPMENT_TIMEOUT_MS = '250';

    db = new InMemoryOrdersDb();
    mockRequestsClient = {
      send: jest.fn().mockReturnValue(
        of({
          orderId: randomUUID(),
          status: 'PREPARING',
          carrier: 'ShopFlow Express',
          trackingNumber: 'SF-12345678',
          estimatedDelivery: '2027-01-03',
        }),
      ),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseService)
      .useValue(db)
      .overrideProvider('FULFILLMENT_SERVICE')
      .useValue({ emit: jest.fn().mockReturnValue(of(true)) })
      .overrideProvider('FULFILLMENT_REQUESTS_SERVICE')
      .useValue(mockRequestsClient)
      .compile();

    app = moduleRef.createNestApplication();
    app.enableShutdownHooks();
    await app.init();

    jwtService = moduleRef.get(JwtService);
    const userId = randomUUID();
    validToken = jwtService.sign({
      sub: userId,
      userId,
      email: 'alice@shopflow.dev',
      roles: ['customer'],
    });
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
    delete process.env.DISABLE_OUTBOX_RELAY;
    delete process.env.SHIPMENT_TIMEOUT_MS;
  });

  it('T-01: POST /api/orders with valid body returns 201 and writes outbox row', async () => {
    const validOrder = {
      items: [{ sku: 'LAPTOP-001', quantity: 2, unitPrice: 1299.99 }],
    };

    const res = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${validToken}`)
      .send(validOrder)
      .expect(201);

    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body.orderId).toBeDefined();
    expect(res.body.status).toBe('PENDING');
    expect(res.body.total).toBe(2599.98);
    expect(db.orders).toHaveLength(1);
    expect(db.outbox).toHaveLength(1);
    expect(db.outbox[0].event_type).toBe('order.created');
    expect(db.outbox[0].payload.orderId).toBe(res.body.orderId);
  });

  it('T-02: POST /api/orders with invalid body returns 400 and writes no outbox row', async () => {
    const invalidOrder = {
      items: [{ sku: '', quantity: -5, unitPrice: 0 }],
    };

    const res = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${validToken}`)
      .send(invalidOrder)
      .expect(400);

    expect(res.body.statusCode).toBe(400);
    expect(res.body.correlationId).toBeDefined();
    expect(db.orders).toHaveLength(0);
    expect(db.outbox).toHaveLength(0);
  });

  it('T-03: Access protected endpoint without JWT returns 401 and guard intercepts', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/orders')
      .send({ items: [{ sku: 'LAPTOP-001', quantity: 1, unitPrice: 100 }] })
      .expect(401);

    expect(res.body.statusCode).toBe(401);
    expect(res.body.message).toContain('No token provided');
  });

  it('T-07: Shipment query returns 503 on timeout', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/orders')
      .set('Authorization', `Bearer ${validToken}`)
      .send({ items: [{ sku: 'MOUSE-001', quantity: 1, unitPrice: 49.99 }] })
      .expect(201);

    mockRequestsClient.send.mockReturnValue(NEVER);

    const res = await request(app.getHttpServer())
      .get(`/api/orders/${createRes.body.orderId}/shipment`)
      .set('Authorization', `Bearer ${validToken}`)
      .expect(503);

    expect(res.body.statusCode).toBe(503);
    expect(res.body.message).toContain('timed out');
  });

  it('T-10: should log lifecycle in correct order (middleware -> guard -> interceptor -> pipe -> handler -> interceptor-out)', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: any[]) => logs.push(args.join(' '));

    try {
      await request(app.getHttpServer())
        .post('/api/orders')
        .set('Authorization', `Bearer ${validToken}`)
        .send({ items: [{ sku: 'LAPTOP-001', quantity: 1, unitPrice: 100 }] })
        .expect(201);
    } finally {
      console.log = originalLog;
    }

    const stages = logs.filter(
      (l) =>
        l.includes('[Middleware]') ||
        l.includes('[Guard]') ||
        l.includes('[Interceptor-In]') ||
        l.includes('[Pipe]') ||
        l.includes('[Handler]') ||
        l.includes('[Interceptor-Out]'),
    );

    expect(stages[0]).toContain('[Middleware]');
    expect(stages[1]).toContain('[Guard]');
    expect(stages[2]).toContain('[Interceptor-In]');
    expect(stages[3]).toContain('[Pipe]');
    expect(stages[4]).toContain('[Handler]');
    expect(stages[5]).toContain('[Interceptor-Out]');
  });

  it('T-09: emits complete startup and shutdown application lifecycle logs', async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: any[]) => logs.push(args.join(' '));

    try {
      const freshModule = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(DatabaseService)
        .useValue(new InMemoryOrdersDb())
        .overrideProvider('FULFILLMENT_SERVICE')
        .useValue({ emit: jest.fn().mockReturnValue(of(true)) })
        .overrideProvider('FULFILLMENT_REQUESTS_SERVICE')
        .useValue(mockRequestsClient)
        .compile();

      const freshApp = freshModule.createNestApplication();
      freshApp.enableShutdownHooks();
      await freshApp.init();
      await (freshApp as unknown as { close(signal?: string): Promise<void> }).close('SIGINT');
    } finally {
      console.log = originalLog;
    }

    const lifecycleLogs = logs.filter((l) => l.includes('[Lifecycle]'));
    expect(lifecycleLogs[0]).toContain('onModuleInit');
    expect(lifecycleLogs[1]).toContain('onApplicationBootstrap');
    expect(lifecycleLogs[2]).toContain('onModuleDestroy');
    expect(lifecycleLogs[3]).toContain('beforeApplicationShutdown');
    expect(lifecycleLogs[3]).toContain('SIGINT');
    expect(lifecycleLogs[4]).toContain('onApplicationShutdown');
    expect(lifecycleLogs[4]).toContain('SIGINT');
  });
});
