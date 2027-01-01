import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { RmqContext } from '@nestjs/microservices';
import { Observable, EMPTY, from } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';

export interface RetryInterceptorOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  queueName?: string;
}

@Injectable()
export class RetryInterceptor implements NestInterceptor {
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;
  private readonly queueName?: string;

  constructor(options: RetryInterceptorOptions = {}) {
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs =
      options.retryDelayMs ??
      parseInt(process.env.RETRY_DELAY_MS || '200', 10);
    this.queueName = options.queueName;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'rpc') {
      return next.handle();
    }

    const rmqContext = context.switchToRpc().getContext<RmqContext>();
    const message = rmqContext.getMessage();
    const channel = rmqContext.getChannelRef();
    const headers = message?.properties?.headers || {};
    const retryCount = Number(headers['x-retry-count'] || 0);

    return next.handle().pipe(
      catchError((error) => {
        const errMsg = error instanceof Error ? error.message : String(error);

        if (retryCount >= this.maxRetries) {
          console.log(
            `[DLQ] Moving message to dead letter after ${retryCount} retries (error: ${errMsg})`,
          );
          channel.nack(message, false, false);
          return EMPTY;
        }

        const nextRetry = retryCount + 1;
        console.log(
          `[Retry] Attempt ${nextRetry}/${this.maxRetries} (error: ${errMsg})`,
        );

        const targetQueue =
          this.queueName || message?.fields?.routingKey;

        return from(
          new Promise<void>((resolve) => {
            setTimeout(() => {
              if (targetQueue && typeof channel.sendToQueue === 'function') {
                channel.sendToQueue(targetQueue, message.content, {
                  ...message.properties,
                  persistent: true,
                  headers: {
                    ...headers,
                    'x-retry-count': nextRetry,
                    'x-last-error': errMsg,
                  },
                });
                channel.ack(message);
              } else {
                channel.nack(message, false, true);
              }
              resolve();
            }, this.retryDelayMs);
          }),
        ).pipe(switchMap(() => EMPTY));
      }),
    );
  }
}
