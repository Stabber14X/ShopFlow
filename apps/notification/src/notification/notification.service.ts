import { Injectable } from '@nestjs/common';
import { DatabaseService, IdempotencyService } from '@shopflow/common';
import {
  NotificationType,
  type OrderCancelledEvent,
  type OrderConfirmedEvent,
  type PaymentRefundedEvent,
} from '@shopflow/contracts';

export interface NotificationRow {
  id: string;
  order_id: string;
  user_id: string | null;
  type: NotificationType;
  message: string;
  correlation_id: string | null;
  created_at: Date;
}

export interface DeadLetterRow {
  id: string;
  queue: string;
  pattern: string | null;
  payload: Record<string, unknown>;
  headers: Record<string, unknown> | null;
  received_at: Date;
}

@Injectable()
export class NotificationService {
  private readonly consumerName = 'notification';

  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async listAll(): Promise<NotificationRow[]> {
    const res = await this.db.query<NotificationRow>(
      'SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100',
    );
    return res.rows;
  }

  async listByOrderId(orderId: string): Promise<NotificationRow[]> {
    const res = await this.db.query<NotificationRow>(
      'SELECT * FROM notifications WHERE order_id = $1 ORDER BY created_at ASC',
      [orderId],
    );
    return res.rows;
  }

  async listDeadLetters(): Promise<DeadLetterRow[]> {
    const res = await this.db.query<DeadLetterRow>(
      'SELECT * FROM dead_letter_messages ORDER BY received_at DESC LIMIT 100',
    );
    return res.rows;
  }

  async recordDeadLetter(entry: {
    queue: string;
    pattern: string | null;
    payload: unknown;
    headers: Record<string, unknown> | null;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO dead_letter_messages (queue, pattern, payload, headers)
       VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
      [
        entry.queue,
        entry.pattern,
        JSON.stringify(entry.payload ?? {}),
        JSON.stringify(entry.headers ?? {}),
      ],
    );
  }

  async handleOrderConfirmed(event: OrderConfirmedEvent): Promise<boolean> {
    return this.recordNotification({
      eventId: event.eventId,
      orderId: event.orderId,
      userId: event.userId,
      type: 'ORDER_CONFIRMED',
      message: `Order ${event.orderId} has been confirmed (total: $${event.total.toFixed(2)}).`,
      correlationId: event.correlationId,
    });
  }

  async handleOrderCancelled(event: OrderCancelledEvent): Promise<boolean> {
    return this.recordNotification({
      eventId: event.eventId,
      orderId: event.orderId,
      userId: event.userId,
      type: 'ORDER_CANCELLED',
      message: `Order ${event.orderId} was cancelled: ${event.reason}`,
      correlationId: event.correlationId,
    });
  }

  async handlePaymentRefunded(event: PaymentRefundedEvent): Promise<boolean> {
    return this.recordNotification({
      eventId: event.eventId,
      orderId: event.orderId,
      userId: event.userId,
      type: 'PAYMENT_REFUNDED',
      message: `Payment ${event.paymentId} ($${event.amount.toFixed(2)}) for order ${event.orderId} was refunded.`,
      correlationId: event.correlationId,
    });
  }

  private async recordNotification(input: {
    eventId: string;
    orderId: string;
    userId: string;
    type: NotificationType;
    message: string;
    correlationId?: string;
  }): Promise<boolean> {
    const inserted = await this.db.transaction(async (tx) => {
      if (
        await this.idempotency.isProcessed(
          input.eventId,
          this.consumerName,
          tx,
        )
      ) {
        return false;
      }

      const res = await tx.query(
        `INSERT INTO notifications (order_id, user_id, type, message, correlation_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (order_id, type) DO NOTHING`,
        [
          input.orderId,
          input.userId,
          input.type,
          input.message,
          input.correlationId ?? null,
        ],
      );

      await this.idempotency.markProcessed(
        input.eventId,
        this.consumerName,
        tx,
      );
      return (res.rowCount ?? 0) > 0;
    });

    if (inserted) {
      console.log(
        `[Notification] Recorded ${input.type} for order ${input.orderId}: ${input.message}`,
      );
    } else {
      console.log(
        `[Notification] Skipping duplicate ${input.type} for order ${input.orderId} (eventId=${input.eventId})`,
      );
    }

    return inserted;
  }
}
