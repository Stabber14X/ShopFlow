import {
  Inject,
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { DatabaseService } from '@shopflow/common';

export interface OutboxEventRow {
  id: string;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: Date;
  published_at: Date | null;
  retry_count: number;
}

@Injectable()
export class OutboxRelay implements OnModuleInit, OnModuleDestroy {
  private interval?: NodeJS.Timeout;
  private running = false;
  private readonly pollIntervalMs: number;

  constructor(
    private readonly db: DatabaseService,
    @Inject('FULFILLMENT_SERVICE')
    private readonly client: ClientProxy,
  ) {
    this.pollIntervalMs = parseInt(
      process.env.OUTBOX_POLL_INTERVAL_MS || '1000',
      10,
    );
  }

  onModuleInit(): void {
    if (process.env.DISABLE_OUTBOX_RELAY === 'true') {
      return;
    }
    this.interval = setInterval(() => {
      void this.poll();
    }, this.pollIntervalMs);
    console.log(
      `[Outbox] Relay started, polling every ${this.pollIntervalMs}ms`,
    );
  }

  onModuleDestroy(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = undefined;
    }
    console.log('[Outbox] Relay stopped');
  }

  async poll(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let publishedCount = 0;

    try {
      const events = await this.db.query<OutboxEventRow>(
        'SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at ASC LIMIT 10',
      );

      for (const event of events.rows) {
        try {
          await this.publish(event);
          await this.db.query(
            'UPDATE outbox SET published_at = NOW() WHERE id = $1',
            [event.id],
          );
          publishedCount++;
          console.log(
            `[Outbox] Published ${event.event_type} (outboxId=${event.id})`,
          );
        } catch (error) {
          await this.db.query(
            'UPDATE outbox SET retry_count = retry_count + 1 WHERE id = $1',
            [event.id],
          );
          console.error(
            `[Outbox] Failed to publish ${event.event_type} (outboxId=${event.id}):`,
            error instanceof Error ? error.message : String(error),
          );
        }
      }
    } catch (error) {
      console.error(
        '[Outbox] Poll cycle error:',
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.running = false;
    }

    return publishedCount;
  }

  triggerPoll(): void {
    if (process.env.DISABLE_OUTBOX_RELAY === 'true') {
      return;
    }
    void this.poll();
  }

  private async publish(event: OutboxEventRow): Promise<void> {
    await firstValueFrom(this.client.emit(event.event_type, event.payload));
  }
}
