import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest();
    const start = Date.now();
    console.log(
      `[Interceptor-In] ${req.correlationId} ${context.getClass().name}.${context.getHandler().name}`,
    );

    return next.handle().pipe(
      tap(() => {
        console.log(
          `[Interceptor-Out] ${req.correlationId} ${Date.now() - start}ms`,
        );
      }),
    );
  }
}
