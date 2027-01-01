import { Pool } from 'pg';
import * as amqp from 'amqplib';
import { randomUUID } from 'crypto';
import { runServiceMigrations } from '../../scripts/migrate';

export interface IsolatedTestContext {
  runId: string;
  exchange: string;
  dlq: string;
  requestsQueue: string;
  queues: {
    orders: string;
    inventory: string;
    payment: string;
    notification: string;
  };
  dbUrls: {
    auth: string;
    orders: string;
    inventory: string;
    payment: string;
    notification: string;
  };
  rmqUrl: string;
}

const PG_ADMIN_URL =
  process.env.PG_ADMIN_URL ||
  'postgresql://postgres:postgres@localhost:5432/postgres';
const PG_APP_BASE =
  process.env.PG_TEST_BASE_URL ||
  'postgresql://shopflow:shopflow_dev@localhost:5432';
const RMQ_URL =
  process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';

const TEST_DBS = [
  'auth_test',
  'orders_test',
  'inventory_test',
  'payment_test',
  'notification_test',
] as const;

export async function createIsolatedTestContext(): Promise<IsolatedTestContext> {
  const runId = randomUUID().slice(0, 8);

  const adminPool = new Pool({ connectionString: PG_ADMIN_URL });
  try {
    for (const dbName of TEST_DBS) {
      await adminPool.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [dbName],
      );
      await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}"`);
      await adminPool.query(`CREATE DATABASE "${dbName}" OWNER shopflow`);
    }
  } finally {
    await adminPool.end();
  }

  const dbUrls = {
    auth: `${PG_APP_BASE}/auth_test`,
    orders: `${PG_APP_BASE}/orders_test`,
    inventory: `${PG_APP_BASE}/inventory_test`,
    payment: `${PG_APP_BASE}/payment_test`,
    notification: `${PG_APP_BASE}/notification_test`,
  };

  await runServiceMigrations({ service: 'auth', connectionString: dbUrls.auth });
  await runServiceMigrations({ service: 'orders', connectionString: dbUrls.orders });
  await runServiceMigrations({ service: 'inventory', connectionString: dbUrls.inventory });
  await runServiceMigrations({ service: 'payment', connectionString: dbUrls.payment });
  await runServiceMigrations({ service: 'notification', connectionString: dbUrls.notification });

  return {
    runId,
    exchange: `shopflow.events_test_${runId}`,
    dlq: `fulfillment.events.dead_test_${runId}`,
    requestsQueue: `fulfillment.requests_test_${runId}`,
    queues: {
      orders: `fulfillment.events.orders_test_${runId}`,
      inventory: `fulfillment.events.inventory_test_${runId}`,
      payment: `fulfillment.events.payment_test_${runId}`,
      notification: `fulfillment.events.notification_test_${runId}`,
    },
    dbUrls,
    rmqUrl: RMQ_URL,
  };
}

export async function cleanupIsolatedQueues(ctx: IsolatedTestContext): Promise<void> {
  const conn = await amqp.connect(ctx.rmqUrl);
  try {
    const ch = await conn.createChannel();
    for (const q of [
      ctx.dlq,
      ctx.requestsQueue,
      ctx.queues.orders,
      ctx.queues.inventory,
      ctx.queues.payment,
      ctx.queues.notification,
    ]) {
      await ch.deleteQueue(q).catch(() => undefined);
    }
    await ch.deleteExchange(ctx.exchange).catch(() => undefined);
    await ch.close();
  } finally {
    await conn.close();
  }
}

export async function waitUntil(
  predicate: () => Promise<boolean>,
  timeoutMs = 10_000,
  intervalMs = 150,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}
