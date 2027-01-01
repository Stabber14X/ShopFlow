import * as amqp from 'amqplib';
import { getRabbitMqUrl } from '@shopflow/contracts';

export async function checkRabbitMqHealth(
  url = getRabbitMqUrl(),
  timeoutMs = 2_000,
): Promise<boolean> {
  let conn: amqp.ChannelModel | null = null;
  try {
    conn = await Promise.race([
      amqp.connect(url),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('RabbitMQ health check timeout')), timeoutMs),
      ),
    ]);
    return true;
  } catch {
    return false;
  } finally {
    if (conn) {
      try {
        await conn.close();
      } catch {
        // ignore close error
      }
    }
  }
}
