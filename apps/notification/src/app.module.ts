import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import {
  CorrelationIdMiddleware,
  DatabaseModule,
  GlobalExceptionFilter,
  IdempotencyService,
  LifecycleAwareModule,
  LoggingInterceptor,
} from '@shopflow/common';
import { NotificationController } from './notification/notification.controller';
import { NotificationService } from './notification/notification.service';
import { DlqConsumerService } from './dlq/dlq.consumer';
import { HealthController } from './health.controller';

@Module({
  imports: [
    DatabaseModule.forRoot({
      envVar: 'NOTIFICATION_DATABASE_URL',
      defaultUrl:
        'postgresql://shopflow:shopflow_dev@localhost:5432/notification_db',
    }),
  ],
  controllers: [NotificationController, HealthController],
  providers: [
    NotificationService,
    IdempotencyService,
    DlqConsumerService,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule extends LifecycleAwareModule implements NestModule {
  protected readonly serviceName = 'notification';

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
