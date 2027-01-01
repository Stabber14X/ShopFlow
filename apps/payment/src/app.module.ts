import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ClientsModule } from '@nestjs/microservices';
import {
  CorrelationIdMiddleware,
  DatabaseModule,
  GlobalExceptionFilter,
  IdempotencyService,
  LifecycleAwareModule,
  LoggingInterceptor,
} from '@shopflow/common';
import { createEventPublisherRmqOptions } from '@shopflow/contracts';
import { PaymentController } from './payment/payment.controller';
import { PaymentService } from './payment/payment.service';
import { HealthController } from './health.controller';

@Module({
  imports: [
    DatabaseModule.forRoot({
      envVar: 'PAYMENT_DATABASE_URL',
      defaultUrl: 'postgresql://shopflow:shopflow_dev@localhost:5432/payment_db',
    }),
    ClientsModule.registerAsync([
      {
        name: 'FULFILLMENT_SERVICE',
        useFactory: () => createEventPublisherRmqOptions(),
      },
    ]),
  ],
  controllers: [PaymentController, HealthController],
  providers: [
    PaymentService,
    IdempotencyService,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule extends LifecycleAwareModule implements NestModule {
  protected readonly serviceName = 'payment';

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
