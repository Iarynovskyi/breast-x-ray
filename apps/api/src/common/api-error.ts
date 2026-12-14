import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';

export interface ApiErrorBody {
  code: string;
  message: string;
  params?: Record<string, string | number>;
}

export function apiError(
  code: string,
  message: string,
  params?: Record<string, string | number>,
): ApiErrorBody {
  return params ? { code, message, params } : { code, message };
}

const STATUS_CODE: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE',
  429: 'TOO_MANY_REQUESTS',
  503: 'SERVICE_UNAVAILABLE',
};

const DTO_CODE = /^([A-Z][A-Z0-9_]+): (.+)$/;

@Catch(HttpException)
export class ApiErrorFilter implements ExceptionFilter {
  private readonly log = new Logger(ApiErrorFilter.name);

  catch(e: HttpException, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const status = e.getStatus();
    const raw = e.getResponse();
    const obj = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    const validation = e instanceof BadRequestException && Array.isArray(obj.message);
    const coded = validation
      ? (obj.message as unknown[]).map((m) => DTO_CODE.exec(String(m))).find(Boolean)
      : undefined;
    const body: Record<string, unknown> = {
      ...obj,
      statusCode: status,
      code:
        typeof obj.code === 'string'
          ? obj.code
          : coded
            ? coded[1]
            : validation
              ? 'VALIDATION'
              : (STATUS_CODE[status] ?? `HTTP_${status}`),
      message:
        typeof raw === 'string'
          ? raw
          : coded
            ? coded[2]
            : Array.isArray(obj.message)
              ? obj.message.join('; ')
              : (obj.message ?? e.message),
    };
    delete body.error;
    if (status >= 500) this.log.error(`${status}: ${String(body.message)}`);
    if (!res.headersSent) res.status(status).json(body);
  }
}
