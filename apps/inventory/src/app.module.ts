import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ClientsModule } from '@nestjs/microservices';
import {
  CorrelationIdMiddleware,
  DatabaseModule,
  GlobalExceptionFilter,
  LifecycleAwareModule,
  LoggingInterceptor,
} from '@shopflow/common';
import { createEventPublisherRmqOptions } from '@shopflow/contracts';
import { IdempotencyService } from './idempotency/idempotency.service';
import { InventoryController } from './inventory/inventory.controller';
import { InventoryService } from './inventory/inventory.service';
import { HealthController } from './health.controller';

@Module({
  imports: [
    DatabaseModule.forRoot({
      envVar: 'INVENTORY_DATABASE_URL',
      defaultUrl:
        'postgresql://shopflow:shopflow_dev@localhost:5432/inventory_db',
    }),
    ClientsModule.registerAsync([
      {
        name: 'FULFILLMENT_SERVICE',
        useFactory: () => createEventPublisherRmqOptions(),
      },
    ]),
  ],
  controllers: [InventoryController, HealthController],
  providers: [
    InventoryService,
    IdempotencyService,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule extends LifecycleAwareModule implements NestModule {
  protected readonly serviceName = 'inventory';

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
