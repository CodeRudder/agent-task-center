import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Response } from 'express';
import { ApiResponse } from '../interfaces/api-response.interface';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errors: any = undefined;
    let error: any = undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object') {
        const responseObj = exceptionResponse as any;
        message = responseObj.message || exception.message;
        errors = responseObj.errors;
        // v5-task-edit-api §3.3: structured error body (e.g. VERSION_CONFLICT)
        error = responseObj.error;
      }
    } else if (exception instanceof Error) {
      // BUG-V106-01 root cause ② (architect ruling 2026-12-01): never echo raw
      // driver messages to clients — TypeORM QueryFailedError carries PG
      // constraint names + SQL detail. Respond generic; keep detail server-side.
      message = 'Internal server error';
      console.error('Unhandled exception:', exception);
    }

    const errorResponse: ApiResponse = {
      success: false,
      statusCode: status,
      message,
      timestamp: new Date().toISOString(),
      ...(errors && { errors }),
      ...(error && { error }),
    };

    response.status(status).json(errorResponse);
  }
}
