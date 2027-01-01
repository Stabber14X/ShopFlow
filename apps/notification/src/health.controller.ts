import { Controller, Get } from '@nestjs/common';
import { DatabaseService, checkRabbitMqHealth } from '@shopflow/common';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  async check() {
    const [dbUp, rmqUp] = await Promise.all([
      this.db.isHealthy(),
      checkRabbitMqHealth(),
    ]);
    return {
      status: dbUp && rmqUp ? 'ok' : 'degraded',
      service: 'notification',
      checks: {
        database: dbUp ? 'up' : 'down',
        rabbitmq: rmqUp ? 'up' : 'down',
      },
      timestamp: new Date().toISOString(),
    };
  }
}
