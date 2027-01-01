import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { DatabaseService } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  UpsertStockDto,
  type OrderCancelledEvent,
  type OrderCreatedEvent,
} from '@shopflow/contracts';
import { IdempotencyService } from '../idempotency/idempotency.service';

export interface StockRow {
  sku: string;
  name: string;
  quantity: number;
  unit_price: string | number;
  updated_at: Date;
}

export interface ReservationOutcome {
  status: 'RESERVED' | 'FAILED' | 'DUPLICATE';
  reason?: string;
}

@Injectable()
export class InventoryService {
  private readonly consumerName = 'inventory';

  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    @Inject('FULFILLMENT_SERVICE')
    private readonly client: ClientProxy,
  ) {}

  async listStock(): Promise<StockRow[]> {
    const res = await this.db.query<StockRow>(
      'SELECT sku, name, quantity, unit_price, updated_at FROM stock ORDER BY sku ASC',
    );
    return res.rows;
  }

  async getStock(sku: string): Promise<StockRow> {
    const res = await this.db.query<StockRow>(
      'SELECT sku, name, quantity, unit_price, updated_at FROM stock WHERE sku = $1',
      [sku],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`SKU ${sku} not found`);
    }
    return res.rows[0];
  }

  async upsertStock(dto: UpsertStockDto): Promise<StockRow> {
    const res = await this.db.query<StockRow>(
      `INSERT INTO stock (sku, name, quantity, unit_price, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (sku) DO UPDATE
       SET name = EXCLUDED.name,
           quantity = EXCLUDED.quantity,
           unit_price = EXCLUDED.unit_price,
           updated_at = NOW()
       RETURNING sku, name, quantity, unit_price, updated_at`,
      [dto.sku, dto.name, dto.quantity, dto.unitPrice],
    );
    return res.rows[0];
  }

  async handleOrderCreated(event: OrderCreatedEvent): Promise<ReservationOutcome> {
    // Aggregate quantities per SKU in sorted order to avoid lock deadlocks
    const requiredBySku = new Map<string, number>();
    for (const item of event.items) {
      requiredBySku.set(
        item.sku,
        (requiredBySku.get(item.sku) ?? 0) + item.quantity,
      );
    }
    const sortedSkus = Array.from(requiredBySku.keys()).sort();

    const outcome: ReservationOutcome = await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return { status: 'DUPLICATE' };
      }

      const existingReservation = await tx.query(
        'SELECT 1 FROM reservations WHERE order_id = $1 LIMIT 1',
        [event.orderId],
      );
      if ((existingReservation.rowCount ?? 0) > 0) {
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return { status: 'DUPLICATE' };
      }

      const stockRes = await tx.query<StockRow>(
        'SELECT sku, name, quantity, unit_price FROM stock WHERE sku = ANY($1::text[]) ORDER BY sku ASC FOR UPDATE',
        [sortedSkus],
      );
      const stockMap = new Map(stockRes.rows.map((r) => [r.sku, r]));

      for (const sku of sortedSkus) {
        const required = requiredBySku.get(sku)!;
        const row = stockMap.get(sku);
        if (!row) {
          await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
          return {
            status: 'FAILED',
            reason: `SKU ${sku} does not exist in inventory`,
          };
        }
        if (row.quantity < required) {
          await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
          return {
            status: 'FAILED',
            reason: `Insufficient stock for SKU ${sku}: requested ${required}, available ${row.quantity}`,
          };
        }
      }

      for (const sku of sortedSkus) {
        const required = requiredBySku.get(sku)!;
        await tx.query(
          'UPDATE stock SET quantity = quantity - $1, updated_at = NOW() WHERE sku = $2',
          [required, sku],
        );
        await tx.query(
          `INSERT INTO reservations (order_id, sku, quantity, status)
           VALUES ($1, $2, $3, 'RESERVED')
           ON CONFLICT (order_id, sku) DO NOTHING`,
          [event.orderId, sku, required],
        );
      }

      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
      return { status: 'RESERVED' };
    });

    if (outcome.status === 'DUPLICATE') {
      console.log(
        `[Inventory] Skipping duplicate order.created eventId=${event.eventId} orderId=${event.orderId}`,
      );
      return outcome;
    }

    if (outcome.status === 'RESERVED') {
      await firstValueFrom(
        this.client.emit(EVENT_PATTERNS.INVENTORY_RESERVED, {
          eventId: randomUUID(),
          orderId: event.orderId,
          userId: event.userId,
          items: event.items,
          total: event.total,
          correlationId: event.correlationId,
          occurredAt: new Date().toISOString(),
        }),
      );
      console.log(
        `[Inventory] Reserved stock for order ${event.orderId}; published inventory.reserved`,
      );
      return outcome;
    }

    await firstValueFrom(
      this.client.emit(EVENT_PATTERNS.INVENTORY_RESERVATION_FAILED, {
        eventId: randomUUID(),
        orderId: event.orderId,
        userId: event.userId,
        reason: outcome.reason || 'Insufficient stock',
        correlationId: event.correlationId,
        occurredAt: new Date().toISOString(),
      }),
    );
    console.log(
      `[Inventory] Reservation failed for order ${event.orderId}: ${outcome.reason}; published inventory.reservation_failed`,
    );
    return outcome;
  }

  async handleOrderCancelled(event: OrderCancelledEvent): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return;
      }

      const reserved = await tx.query<{ sku: string; quantity: number }>(
        `SELECT sku, quantity FROM reservations
         WHERE order_id = $1 AND status = 'RESERVED'
         ORDER BY sku ASC FOR UPDATE`,
        [event.orderId],
      );

      for (const row of reserved.rows) {
        await tx.query(
          'UPDATE stock SET quantity = quantity + $1, updated_at = NOW() WHERE sku = $2',
          [row.quantity, row.sku],
        );
      }

      if (reserved.rows.length > 0) {
        await tx.query(
          `UPDATE reservations SET status = 'RELEASED' WHERE order_id = $1 AND status = 'RESERVED'`,
          [event.orderId],
        );
        console.log(
          `[Inventory] Released reserved stock for cancelled order ${event.orderId}`,
        );
      }

      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
    });
  }
}
