import * as fs from 'fs';
import * as path from 'path';
import * as dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: path.join(process.cwd(), '.env') });

export interface ServiceMigrationTarget {
  service: 'auth' | 'orders' | 'inventory' | 'payment' | 'notification';
  connectionString: string;
}

export async function runServiceMigrations(
  target: ServiceMigrationTarget,
): Promise<void> {
  const dir = path.join(process.cwd(), 'migrations', target.service);
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const pool = new Pool({ connectionString: target.connectionString });
  try {
    for (const file of files) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf-8');
      await pool.query(sql);
      console.log(`[Migrate] Applied ${target.service}/${file}`);
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const targets: ServiceMigrationTarget[] = [
    {
      service: 'auth',
      connectionString:
        process.env.AUTH_DATABASE_URL ||
        'postgresql://shopflow:shopflow_dev@localhost:5432/auth_db',
    },
    {
      service: 'orders',
      connectionString:
        process.env.ORDERS_DATABASE_URL ||
        'postgresql://shopflow:shopflow_dev@localhost:5432/orders_db',
    },
    {
      service: 'inventory',
      connectionString:
        process.env.INVENTORY_DATABASE_URL ||
        'postgresql://shopflow:shopflow_dev@localhost:5432/inventory_db',
    },
    {
      service: 'payment',
      connectionString:
        process.env.PAYMENT_DATABASE_URL ||
        'postgresql://shopflow:shopflow_dev@localhost:5432/payment_db',
    },
    {
      service: 'notification',
      connectionString:
        process.env.NOTIFICATION_DATABASE_URL ||
        'postgresql://shopflow:shopflow_dev@localhost:5432/notification_db',
    },
  ];

  for (const target of targets) {
    await runServiceMigrations(target);
  }
  console.log('[Migrate] All service databases are up to date.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Migrate] Migration failed:', err);
    process.exit(1);
  });
}
