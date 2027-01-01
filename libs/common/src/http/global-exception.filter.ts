import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
} from '@nestjs/common';
import { Response } from 'express';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw exception;
    }

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest();
    const status =
      exception instanceof HttpException ? exception.getStatus() : 500;
    const exceptionName =
      exception && typeof exception === 'object' && exception.constructor
        ? exception.constructor.name
        : 'UnknownError';

    console.log(
      `[Filter] ${request.correlationId} Caught ${exceptionName}, status ${status}`,
    );

    const exceptionResponse =
      exception instanceof HttpException ? exception.getResponse() : null;
    const details =
      exceptionResponse &&
      typeof exceptionResponse === 'object' &&
      'errors' in exceptionResponse
        ? (exceptionResponse as Record<string, unknown>).errors
        : undefined;

    response.status(status).json({
      statusCode: status,
      correlationId: request.correlationId,
      timestamp: new Date().toISOString(),
      path: request.url,
      message:
        exception instanceof Error ? exception.message : 'Internal error',
      ...(details ? { errors: details } : {}),
    });
  }
}
