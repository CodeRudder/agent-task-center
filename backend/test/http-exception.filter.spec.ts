import { HttpExceptionFilter } from '../src/common/filters/http-exception.filter';
import { BadRequestException } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

describe('HttpExceptionFilter — BUG-V106-01 root cause ②: no driver-detail leakage', () => {
  const makeHost = () => {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host: any = {
      switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => ({}) }),
      switchToRpc: () => ({}),
      switchToWs: () => ({}),
    };
    return { host, status, json };
  };

  it('should_return_generic_message_for_query_failed_error_without_pg_detail', () => {
    const { host, status, json } = makeHost();
    const dbg = new QueryFailedError(
      'UPDATE tasks SET title=$1 WHERE id=$2',
      ['x', 'task-1'],
      new Error('null value in column "title" violates not-null constraint'),
    );
    new HttpExceptionFilter().catch(dbg, host);
    expect(status).toHaveBeenCalledWith(500);
    const body = json.mock.calls[0][0];
    expect(body.message).toBe('Internal server error');
    expect(JSON.stringify(body)).not.toContain('violates not-null');
    expect(JSON.stringify(body)).not.toContain('UPDATE tasks');
  });

  it('should_log_detail_server_side_for_unhandled_errors', () => {
    const { host } = makeHost();
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    new HttpExceptionFilter().catch(new Error('secret-internal-detail'), host);
    expect(spy).toHaveBeenCalled();
    expect(String(spy.mock.calls[0][1] ?? spy.mock.calls[0][0])).toContain('secret-internal-detail');
    spy.mockRestore();
  });

  it('should_keep_structured_contract_for_http_exceptions', () => {
    const { host, status, json } = makeHost();
    const ex = new BadRequestException({
      message: 'TITLE_REQUIRED: title must not be null',
      error: { code: 'TITLE_REQUIRED', message: 'title must not be null', details: {} },
    });
    new HttpExceptionFilter().catch(ex, host);
    expect(status).toHaveBeenCalledWith(400);
    const body = json.mock.calls[0][0];
    expect(body.message).toContain('TITLE_REQUIRED');
    expect(body.error.code).toBe('TITLE_REQUIRED');
  });
});
