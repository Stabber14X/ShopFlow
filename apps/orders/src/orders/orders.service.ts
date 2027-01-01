import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'crypto';
import { firstValueFrom, timeout, catchError, throwError } from 'rxjs';
import { DatabaseService, IdempotencyService } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  MESSAGE_PATTERNS,
  OrderItem,
  OrderStatus,
  REQUEST_TIMEOUT_MS,
  ShipmentFindResponse,
  calculateOrderTotal,
  type InventoryReservationFailedEvent,
  type PaymentFailedEvent,
  type PaymentSucceededEvent,
} from '@shopflow/contracts';
import { OutboxRelay } from '../outbox/outbox.relay';

export interface OrderRow {
  id: string;
  user_id: string;
  status: OrderStatus;
  items: OrderItem[];
  total: string | number;
  cancel_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface OrderDto {
  orderId: string;
  userId: string;
  status: OrderStatus;
  items: OrderItem[];
  total: number;
  cancelReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class OrdersService {
  private readonly consumerName = 'orders';

  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    private readonly outboxRelay: OutboxRelay,
    @Inject('FULFILLMENT_REQUESTS_SERVICE')
    private readonly fulfillmentClient: ClientProxy,
  ) {}

  async createOrder(
    userId: string,
    items: OrderItem[],
    correlationId?: string,
  ): Promise<OrderDto> {
    const total = calculateOrderTotal(items);

    const created = await this.db.transaction(async (tx) => {
      const orderResult = await tx.query<OrderRow>(
        `INSERT INTO orders (user_id, status, items, total)
         VALUES ($1, 'PENDING', $2::jsonb, $3)
         RETURNING *`,
        [userId, JSON.stringify(items), total],
      );
      const order = orderResult.rows[0];

      const eventPayload = {
        eventId: randomUUID(),
        orderId: order.id,
        userId,
        items,
        total: Number(order.total),
        correlationId,
        occurredAt: new Date().toISOString(),
      };

      await tx.query(
        `INSERT INTO outbox (event_type, payload)
         VALUES ($1, $2::jsonb)`,
        [EVENT_PATTERNS.ORDER_CREATED, JSON.stringify(eventPayload)],
      );

      return order;
    });

    console.log(
      `[Handler] ${correlationId ?? ''} Created order ${created.id} (status=PENDING, total=${total})`,
    );

    this.outboxRelay.triggerPoll();
    return this.toDto(created);
  }

  async findById(orderId: string): Promise<OrderDto> {
    const result = await this.db.query<OrderRow>(
      'SELECT * FROM orders WHERE id = $1',
      [orderId],
    );
    const row = result.rows[0];
    if (!row) {
      throw new NotFoundException(`Order ${orderId} not found`);
    }
    return this.toDto(row);
  }

  async listByUser(userId: string): Promise<OrderDto[]> {
    const result = await this.db.query<OrderRow>(
      'SELECT * FROM orders WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
      [userId],
    );
    return result.rows.map((row) => this.toDto(row));
  }

  async handlePaymentSucceeded(event: PaymentSucceededEvent): Promise<void> {
    const processed = await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return false;
      }

      const orderRes = await tx.query<OrderRow>(
        'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
        [event.orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return false;
      }

      if (order.status === 'CANCELLED') {
        // Race condition safeguard: order was already cancelled -> trigger order.cancelled so payment refunds
        const cancelPayload = {
          eventId: randomUUID(),
          orderId: order.id,
          userId: order.user_id,
          reason: order.cancel_reason || 'Order already cancelled',
          correlationId: event.correlationId,
          occurredAt: new Date().toISOString(),
        };
        await tx.query(
          'INSERT INTO outbox (event_type, payload) VALUES ($1, $2::jsonb)',
          [EVENT_PATTERNS.ORDER_CANCELLED, JSON.stringify(cancelPayload)],
        );
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return true;
      }

      await tx.query(
        `UPDATE orders SET status = 'CONFIRMED', updated_at = NOW() WHERE id = $1`,
        [event.orderId],
      );

      const confirmedPayload = {
        eventId: randomUUID(),
        orderId: order.id,
        userId: order.user_id,
        total: Number(order.total),
        correlationId: event.correlationId,
        occurredAt: new Date().toISOString(),
      };

      await tx.query(
        'INSERT INTO outbox (event_type, payload) VALUES ($1, $2::jsonb)',
        [EVENT_PATTERNS.ORDER_CONFIRMED, JSON.stringify(confirmedPayload)],
      );

      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
      return true;
    });

    if (processed) {
      console.log(
        `[Orders] Order ${event.orderId} updated to CONFIRMED; queued order.confirmed`,
      );
      this.outboxRelay.triggerPoll();
    }
  }

  async handleOrderCancellation(
    event: InventoryReservationFailedEvent | PaymentFailedEvent,
  ): Promise<void> {
    const processed = await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return false;
      }

      const orderRes = await tx.query<OrderRow>(
        'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
        [event.orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return false;
      }

      await tx.query(
        `UPDATE orders SET status = 'CANCELLED', cancel_reason = $2, updated_at = NOW() WHERE id = $1`,
        [event.orderId, event.reason],
      );

      const cancelledPayload = {
        eventId: randomUUID(),
        orderId: order.id,
        userId: order.user_id,
        reason: event.reason,
        correlationId: event.correlationId,
        occurredAt: new Date().toISOString(),
      };

      await tx.query(
        'INSERT INTO outbox (event_type, payload) VALUES ($1, $2::jsonb)',
        [EVENT_PATTERNS.ORDER_CANCELLED, JSON.stringify(cancelledPayload)],
      );

      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
      return true;
    });

    if (processed) {
      console.log(
        `[Orders] Order ${event.orderId} updated to CANCELLED (reason=${event.reason}); queued order.cancelled`,
      );
      this.outboxRelay.triggerPoll();
    }
  }

  async findShipmentByOrderId(
    orderId: string,
    correlationId?: string,
  ): Promise<ShipmentFindResponse> {
    // Ensure order exists first (returns 404 if unknown order)
    await this.findById(orderId);

    const timeoutMs = parseInt(
      process.env.SHIPMENT_TIMEOUT_MS || String(REQUEST_TIMEOUT_MS),
      10,
    );

    try {
      return await firstValueFrom(
        this.fulfillmentClient
          .send<ShipmentFindResponse>(MESSAGE_PATTERNS.SHIPMENT_FIND, {
            orderId,
            correlationId,
          })
          .pipe(
            timeout(timeoutMs),
            catchError((err) => throwError(() => err)),
          ),
      );
    } catch (error) {
      throw new ServiceUnavailableException(
        `Shipment service unavailable or timed out after ${timeoutMs}ms: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async resolveShipment(orderId: string): Promise<ShipmentFindResponse> {
    const delayMs = parseInt(process.env.FULFILLMENT_HANDLER_DELAY_MS || '0', 10);
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const result = await this.db.query<OrderRow>(
      'SELECT * FROM orders WHERE id = $1',
      [orderId],
    );
    const order = result.rows[0];
    const shipmentStatus =
      !order
        ? 'NOT_FOUND'
        : order.status === 'CONFIRMED'
          ? 'IN_TRANSIT'
          : order.status === 'CANCELLED'
            ? 'CANCELLED'
            : 'PREPARING';

    const estimated = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    return {
      orderId,
      status: shipmentStatus,
      carrier: 'ShopFlow Express',
      trackingNumber: `SF-${orderId.slice(0, 8).toUpperCase()}`,
      estimatedDelivery: estimated,
    };
  }

  private toDto(row: OrderRow): OrderDto {
    return {
      orderId: row.id,
      userId: row.user_id,
      status: row.status,
      items: typeof row.items === 'string' ? JSON.parse(row.items) : row.items,
      total: Number(row.total),
      cancelReason: row.cancel_reason,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
