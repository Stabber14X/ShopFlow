import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import * as amqp from 'amqplib';
import {
  FULFILLMENT_DLQ,
  fulfillmentDlqOptions,
  getRabbitMqUrl,
} from '@shopflow/contracts';
import { NotificationService } from '../notification/notification.service';

/**
 * Dedicated Dead-Letter Queue consumer on `fulfillment.events.dead` (Spec 5.3.5).
 * Records any dead-lettered messages to PostgreSQL and logs them for manual inspection.
 */
@Injectable()
export class DlqConsumerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private connection: amqp.ChannelModel | null = null;
  private channel: amqp.Channel | null = null;

  constructor(private readonly notificationService: NotificationService) {}

  async onApplicationBootstrap(): Promise<void> {
    if (process.env.DISABLE_DLQ_CONSUMER === 'true') {
      return;
    }

    try {
      this.connection = await amqp.connect(getRabbitMqUrl());
      this.channel = await this.connection.createChannel();
      await this.channel.assertQueue(FULFILLMENT_DLQ, fulfillmentDlqOptions);

      await this.channel.consume(
        FULFILLMENT_DLQ,
        async (msg) => {
          if (!msg || !this.channel) return;
          const raw = msg.content.toString('utf-8');
          let parsed: unknown = raw;
          let pattern: string | null = null;
          try {
            const json = JSON.parse(raw);
            parsed = json;
            if (json && typeof json === 'object' && 'pattern' in json) {
              pattern = String(json.pattern);
            }
          } catch {
            parsed = { raw };
          }

          console.log(
            `[DLQ-Consumer] Captured dead-letter message from ${FULFILLMENT_DLQ} pattern=${pattern ?? 'unknown'}`,
          );

          try {
            await this.notificationService.recordDeadLetter({
              queue: FULFILLMENT_DLQ,
              pattern,
              payload: parsed,
              headers: (msg.properties.headers as Record<string, unknown>) ?? null,
            });
            this.channel.ack(msg);
          } catch (err) {
            console.error(
              '[DLQ-Consumer] Failed to persist dead-letter message:',
              err instanceof Error ? err.message : String(err),
            );
            this.channel.nack(msg, false, true);
          }
        },
        { noAck: false },
      );

      console.log(`[DLQ-Consumer] Listening on ${FULFILLMENT_DLQ}`);
    } catch (error) {
      console.error(
        `[DLQ-Consumer] Could not connect to ${FULFILLMENT_DLQ}:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      if (this.channel) {
        await this.channel.close();
        this.channel = null;
      }
      if (this.connection) {
        await this.connection.close();
        this.connection = null;
      }
    } catch {
      // ignore teardown errors
    }
  }
}
