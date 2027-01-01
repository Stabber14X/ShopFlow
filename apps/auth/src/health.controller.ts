import { Controller, Get } from '@nestjs/common';
import { DatabaseService } from '@shopflow/common';

@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Get()
  async check() {
    const dbUp = await this.db.isHealthy();
    return {
      status: dbUp ? 'ok' : 'degraded',
      service: 'auth',
      checks: {
        database: dbUp ? 'up' : 'down',
      },
      timestamp: new Date().toISOString(),
    };
  }
}
