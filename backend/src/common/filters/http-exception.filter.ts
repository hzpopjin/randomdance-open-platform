import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { SystemLogService } from '../../modules/system-logs/system-log.service';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly systemLogService?: SystemLogService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = '服务器内部错误';
    let code = 1;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const resp = exception.getResponse();
      if (typeof resp === 'object' && resp !== null) {
        const r = resp as Record<string, any>;
        message = r.message
          ? Array.isArray(r.message)
            ? r.message.join('; ')
            : r.message
          : message;
        code = r.code ?? status;
      } else {
        message = String(resp);
      }
    } else if (exception instanceof Error && (exception as any).type === 'entity.parse.failed') {
      status = code = 400;
      message = '请求格式不正确';
    }
    if ((exception as any)?.type === 'entity.too.large') {
      status = code = 413;
      message = '请求内容过大';
    }
    if (status >= 500) message = '服务器内部错误';

    // Parser, SQL and middleware errors can contain input bytes. For credential
    // endpoints never echo arbitrary exception messages, including invalid JSON.
    let requestPath = (request.originalUrl || request.url || '').split('?')[0];
    try { requestPath = decodeURIComponent(requestPath); } catch { /* keep literal */ }
    if (/\/(?:admin\/(?:push-channels|push-deliveries)|push-devices)(?:\/|$)/i.test(requestPath)) {
      message = status >= 500 ? '推送配置服务暂不可用' :
        status === 409 ? '配置或模拟请求冲突，请刷新后重试' :
        status === 401 ? '请重新登录' : status === 403 ? '无权访问推送配置' : '推送配置请求不正确';
    }

    if (status === HttpStatus.UNAUTHORIZED) code = 10002;

    void this.systemLogService?.createFromRequest(request, {
      level: status >= 500 ? 'error' : 'warn',
      type: 'api_error',
      status_code: status,
      business_code: code,
      message,
      duration_ms: 0,
      error_stack: exception instanceof Error ? exception.stack : undefined,
    });

    response.status(status).json({ code, message, data: null });
  }
}
