import {
  MiddlewareConsumer,
  Module,
  NestModule,
  OnModuleInit,
  OnApplicationBootstrap,
  OnModuleDestroy,
  BeforeApplicationShutdown,
  OnApplicationShutdown,
} from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ClientsModule } from '@nestjs/microservices';
import {
  DatabaseModule,
  IdempotencyService,
  getJwtSecret,
} from '@shopflow/common';
import {
  createEventPublisherRmqOptions,
  createRequestsRmqOptions,
} from '@shopflow/contracts';
import { CorrelationIdMiddleware } from './middleware/correlation-id.middleware';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { LoggingInterceptor } from './interceptors/logging.interceptor';
import { GlobalExceptionFilter } from './filters/global-exception.filter';
import { OrdersController } from './orders/orders.controller';
import { OrdersService } from './orders/orders.service';
import { OutboxRelay } from './outbox/outbox.relay';
import { HealthController } from './health.controller';

@Module({
  imports: [
    DatabaseModule.forRoot({
      envVar: 'ORDERS_DATABASE_URL',
      defaultUrl: 'postgresql://shopflow:shopflow_dev@localhost:5432/orders_db',
    }),
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '24h' },
    }),
    ClientsModule.registerAsync([
      {
        name: 'FULFILLMENT_SERVICE',
        useFactory: () => createEventPublisherRmqOptions(),
      },
      {
        name: 'FULFILLMENT_REQUESTS_SERVICE',
        useFactory: () => createRequestsRmqOptions(),
      },
    ]),
  ],
  controllers: [OrdersController, HealthController],
  providers: [
    OrdersService,
    OutboxRelay,
    IdempotencyService,
    JwtAuthGuard,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule
  implements
    NestModule,
    OnModuleInit,
    OnApplicationBootstrap,
    OnModuleDestroy,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }

  onModuleInit(): void {
    console.log('[Lifecycle] onModuleInit — modules initialized');
  }

  onApplicationBootstrap(): void {
    console.log(
      '[Lifecycle] onApplicationBootstrap — all modules ready, starting listener',
    );
  }

  onModuleDestroy(): void {
    console.log(
      '[Lifecycle] onModuleDestroy — closing DB pool, RabbitMQ channel',
    );
  }

  beforeApplicationShutdown(signal?: string): void {
    console.log(
      `[Lifecycle] beforeApplicationShutdown — signal: ${signal}, draining in-flight`,
    );
  }

  onApplicationShutdown(signal?: string): void {
    console.log(
      `[Lifecycle] onApplicationShutdown — cleanup complete, signal: ${signal}`,
    );
  }
}
