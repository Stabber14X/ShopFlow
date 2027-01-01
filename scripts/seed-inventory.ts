import * as path from 'path';
import * as dotenv from 'dotenv';
import { Pool } from 'pg';

dotenv.config({ path: path.join(process.cwd(), '.env') });

const INITIAL_STOCK = [
  { sku: 'LAPTOP-001', name: 'ShopFlow Pro Laptop 14"', quantity: 25, unitPrice: 1299.99 },
  { sku: 'MOUSE-001', name: 'Ergonomic Wireless Mouse', quantity: 100, unitPrice: 49.99 },
  { sku: 'KEYBOARD-001', name: 'Mechanical Keyboard', quantity: 50, unitPrice: 129.99 },
  { sku: 'HEADSET-001', name: 'Noise-Cancelling Headset', quantity: 40, unitPrice: 199.99 },
  { sku: 'LOW-STOCK-001', name: 'Limited Edition Dock', quantity: 2, unitPrice: 249.0 },
];

async function seed() {
  const connectionString =
    process.env.INVENTORY_DATABASE_URL ||
    'postgresql://shopflow:shopflow_dev@localhost:5432/inventory_db';

  const pool = new Pool({ connectionString });
  try {
    for (const item of INITIAL_STOCK) {
      await pool.query(
        `INSERT INTO stock (sku, name, quantity, unit_price, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (sku) DO UPDATE
         SET name = EXCLUDED.name,
             quantity = EXCLUDED.quantity,
             unit_price = EXCLUDED.unit_price,
             updated_at = NOW()`,
        [item.sku, item.name, item.quantity, item.unitPrice],
      );
      console.log(`[Seed] Upserted ${item.sku} (qty=${item.quantity})`);
    }
    console.log('[Seed] Inventory seeding complete.');
  } finally {
    await pool.end();
  }
}

seed().catch((err) => {
  console.error('[Seed] Failed:', err);
  process.exit(1);
});
