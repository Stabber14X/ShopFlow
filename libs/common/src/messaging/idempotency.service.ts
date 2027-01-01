import { Injectable } from '@nestjs/common';
import { DatabaseService, QueryExecutor } from '../database/database.service';

@Injectable()
export class IdempotencyService {
  constructor(private readonly db: DatabaseService) {}

  async isProcessed(
    eventId: string,
    consumer: string,
    executor: QueryExecutor = this.db,
  ): Promise<boolean> {
    const result = await executor.query(
      'SELECT 1 FROM processed_events WHERE event_id = $1 AND consumer = $2',
      [eventId, consumer],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async markProcessed(
    eventId: string,
    consumer: string,
    executor: QueryExecutor = this.db,
  ): Promise<void> {
    await executor.query(
      'INSERT INTO processed_events (event_id, consumer, processed_at) VALUES ($1, $2, NOW()) ON CONFLICT DO NOTHING',
      [eventId, consumer],
    );
  }
}
