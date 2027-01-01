import {
  Injectable,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface ProxyResult {
  status: number;
  data: unknown;
}

@Injectable()
export class ProxyService {
  async forward(
    targetUrl: string,
    options: {
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
      body?: unknown;
      correlationId?: string;
      authorization?: string;
      timeoutMs?: number;
    },
  ): Promise<ProxyResult> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (options.correlationId) {
      headers['x-request-id'] = options.correlationId;
    }
    if (options.authorization) {
      headers['authorization'] = options.authorization;
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      options.timeoutMs ?? 10_000,
    );

    try {
      const response = await fetch(targetUrl, {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      let parsed: unknown = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = { message: text };
        }
      }

      if (!response.ok) {
        const message =
          parsed && typeof parsed === 'object' && 'message' in parsed
            ? (parsed as Record<string, unknown>).message
            : response.statusText;
        throw new HttpException(
          parsed && typeof parsed === 'object'
            ? (parsed as Record<string, unknown>)
            : { message },
          response.status,
        );
      }

      return { status: response.status, data: parsed };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw new ServiceUnavailableException(
        `Downstream service unavailable (${targetUrl}): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
