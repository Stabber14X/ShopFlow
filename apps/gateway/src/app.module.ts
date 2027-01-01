import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import {
  CorrelationIdMiddleware,
  GlobalExceptionFilter,
  JwtAuthGuard,
  LifecycleAwareModule,
  LoggingInterceptor,
  getJwtSecret,
} from '@shopflow/common';
import { GatewayController } from './gateway.controller';
import { HealthController } from './health.controller';
import { ProxyService } from './proxy/proxy.service';

@Module({
  imports: [
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '24h' },
    }),
  ],
  controllers: [GatewayController, HealthController],
  providers: [
    ProxyService,
    JwtAuthGuard,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule extends LifecycleAwareModule implements NestModule {
  protected readonly serviceName = 'gateway';

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
