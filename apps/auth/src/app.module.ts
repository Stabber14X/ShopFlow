import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import {
  CorrelationIdMiddleware,
  DatabaseModule,
  GlobalExceptionFilter,
  LifecycleAwareModule,
  LoggingInterceptor,
  getJwtSecret,
} from '@shopflow/common';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { HealthController } from './health.controller';

@Module({
  imports: [
    DatabaseModule.forRoot({
      envVar: 'AUTH_DATABASE_URL',
      defaultUrl: 'postgresql://shopflow:shopflow_dev@localhost:5432/auth_db',
    }),
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: '24h' },
    }),
  ],
  controllers: [AuthController, HealthController],
  providers: [
    AuthService,
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule extends LifecycleAwareModule implements NestModule {
  protected readonly serviceName = 'auth';

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
