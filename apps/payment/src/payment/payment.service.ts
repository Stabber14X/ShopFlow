import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'crypto';
import { firstValueFrom } from 'rxjs';
import { DatabaseService, IdempotencyService } from '@shopflow/common';
import {
  EVENT_PATTERNS,
  PaymentStatus,
  type InventoryReservedEvent,
  type OrderCancelledEvent,
} from '@shopflow/contracts';

export interface PaymentRow {
  id: string;
  order_id: string;
  user_id: string;
  amount: string | number;
  status: PaymentStatus;
  failure_reason: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface ChargeOutcome {
  status: 'SUCCEEDED' | 'FAILED' | 'DUPLICATE';
  paymentId?: string;
  reason?: string;
}

@Injectable()
export class PaymentService {
  private readonly consumerName = 'payment';

  constructor(
    private readonly db: DatabaseService,
    private readonly idempotency: IdempotencyService,
    @Inject('FULFILLMENT_SERVICE')
    private readonly client: ClientProxy,
  ) {}

  async getByOrderId(orderId: string): Promise<PaymentRow> {
    const res = await this.db.query<PaymentRow>(
      'SELECT * FROM payments WHERE order_id = $1',
      [orderId],
    );
    if (!res.rows[0]) {
      throw new NotFoundException(`Payment for order ${orderId} not found`);
    }
    return res.rows[0];
  }

  async handleInventoryReserved(
    event: InventoryReservedEvent,
  ): Promise<ChargeOutcome> {
    const failureRate = parseFloat(process.env.PAYMENT_FAILURE_RATE || '0');
    const shouldFail =
      !Number.isNaN(failureRate) && failureRate > 0 && Math.random() < failureRate;

    const outcome: ChargeOutcome = await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return { status: 'DUPLICATE' };
      }

      const existing = await tx.query<PaymentRow>(
        'SELECT * FROM payments WHERE order_id = $1',
        [event.orderId],
      );
      if ((existing.rowCount ?? 0) > 0) {
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return { status: 'DUPLICATE' };
      }

      if (shouldFail) {
        const reason = 'Simulated card decline (PAYMENT_FAILURE_RATE)';
        const inserted = await tx.query<PaymentRow>(
          `INSERT INTO payments (order_id, user_id, amount, status, failure_reason)
           VALUES ($1, $2, $3, 'FAILED', $4)
           RETURNING *`,
          [event.orderId, event.userId, event.total, reason],
        );
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return { status: 'FAILED', paymentId: inserted.rows[0].id, reason };
      }

      const inserted = await tx.query<PaymentRow>(
        `INSERT INTO payments (order_id, user_id, amount, status)
         VALUES ($1, $2, $3, 'SUCCEEDED')
         RETURNING *`,
        [event.orderId, event.userId, event.total],
      );
      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
      return { status: 'SUCCEEDED', paymentId: inserted.rows[0].id };
    });

    if (outcome.status === 'DUPLICATE') {
      console.log(
        `[Payment] Skipping duplicate inventory.reserved eventId=${event.eventId} orderId=${event.orderId}`,
      );
      return outcome;
    }

    if (outcome.status === 'SUCCEEDED') {
      await firstValueFrom(
        this.client.emit(EVENT_PATTERNS.PAYMENT_SUCCEEDED, {
          eventId: randomUUID(),
          paymentId: outcome.paymentId,
          orderId: event.orderId,
          userId: event.userId,
          amount: event.total,
          correlationId: event.correlationId,
          occurredAt: new Date().toISOString(),
        }),
      );
      console.log(
        `[Payment] Charged order ${event.orderId} (${event.total}); published payment.succeeded`,
      );
      return outcome;
    }

    await firstValueFrom(
      this.client.emit(EVENT_PATTERNS.PAYMENT_FAILED, {
        eventId: randomUUID(),
        paymentId: outcome.paymentId,
        orderId: event.orderId,
        userId: event.userId,
        amount: event.total,
        reason: outcome.reason || 'Payment declined',
        correlationId: event.correlationId,
        occurredAt: new Date().toISOString(),
      }),
    );
    console.log(
      `[Payment] Charge failed for order ${event.orderId}: ${outcome.reason}; published payment.failed`,
    );
    return outcome;
  }

  async handleOrderCancelled(event: OrderCancelledEvent): Promise<boolean> {
    const refunded = await this.db.transaction(async (tx) => {
      if (await this.idempotency.isProcessed(event.eventId, this.consumerName, tx)) {
        return null;
      }

      const existing = await tx.query<PaymentRow>(
        'SELECT * FROM payments WHERE order_id = $1 FOR UPDATE',
        [event.orderId],
      );
      const payment = existing.rows[0];

      if (payment && payment.status === 'SUCCEEDED') {
        await tx.query(
          `UPDATE payments SET status = 'REFUNDED', updated_at = NOW() WHERE id = $1`,
          [payment.id],
        );
        await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
        return payment;
      }

      await this.idempotency.markProcessed(event.eventId, this.consumerName, tx);
      return null;
    });

    if (refunded) {
      await firstValueFrom(
        this.client.emit(EVENT_PATTERNS.PAYMENT_REFUNDED, {
          eventId: randomUUID(),
          paymentId: refunded.id,
          orderId: event.orderId,
          userId: event.userId,
          amount: Number(refunded.amount),
          reason: event.reason,
          correlationId: event.correlationId,
          occurredAt: new Date().toISOString(),
        }),
      );
      console.log(
        `[Payment] Refunded payment ${refunded.id} for cancelled order ${event.orderId}; published payment.refunded`,
      );
      return true;
    }

    return false;
  }
}
