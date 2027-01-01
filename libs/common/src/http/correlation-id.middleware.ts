import { Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { randomUUID } from 'crypto';

export interface RequestWithContext extends Request {
  correlationId?: string;
  user?: {
    sub: string;
    userId: string;
    email: string;
    roles: string[];
  };
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithContext, res: Response, next: NextFunction): void {
    const correlationId =
      (req.headers['x-request-id'] as string) || randomUUID();
    req.correlationId = correlationId;
    res.setHeader('x-request-id', correlationId);
    console.log(
      `[Middleware] ${correlationId} ${req.method} ${req.originalUrl || req.url}`,
    );
    next();
  }
}
