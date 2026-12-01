import { XssFilterMiddleware } from '../src/common/middleware/xss-filter.middleware';
import { Request, Response } from 'express';

describe('XssFilterMiddleware', () => {
  let middleware: XssFilterMiddleware;
  let req: Partial<Request> & { body?: any; query?: any; params?: any };
  let res: Partial<Response>;
  let setHeader: jest.Mock;
  let next: jest.Mock;

  beforeEach(() => {
    middleware = new XssFilterMiddleware();
    req = { body: {}, query: {}, params: {} };
    setHeader = jest.fn();
    res = { setHeader: setHeader as Response['setHeader'] };
    next = jest.fn();
  });

  const run = () => middleware.use(req as Request, res as Response, next);

  it('should_call_next_when_request_is_processed', () => {
    run();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('should_set_security_headers_when_response_is_prepared', () => {
    run();
    expect(setHeader).toHaveBeenCalledWith('X-XSS-Protection', '1; mode=block');
    expect(setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
  });

  it('should_strip_script_tags_from_body_strings', () => {
    req.body = { title: 'hello<script>alert(1)</script>world' };
    run();
    expect(req.body.title).not.toContain('<script>');
    expect(req.body.title).toBe('hello&lt;script&gt;alert(1)&lt;&#x2F;script&gt;world');
  });

  it('should_escape_html_entities_in_body_strings', () => {
    req.body = { description: '<b>bold</b> & "quoted" text' };
    run();
    expect(req.body.description).toContain('&lt;b&gt;');
    expect(req.body.description).toContain('&amp;');
    expect(req.body.description).toContain('&quot;');
    expect(req.body.description).not.toContain('<b>');
  });

  it('should_remove_event_handlers_from_body_strings', () => {
    req.body = { title: "click onerror='steal()' here" };
    run();
    expect(req.body.title).not.toContain("onerror='steal()'");
  });

  it('should_remove_javascript_protocol_from_body_strings', () => {
    req.body = { title: 'javascript:alert(1)' };
    run();
    expect(req.body.title).not.toContain('javascript:');
  });

  it('should_sanitize_nested_objects_and_arrays', () => {
    req.body = { meta: { tags: ['<script>x</script>', 'safe'], nested: { deep: '<img src=x onerror=y>' } } };
    run();
    expect(req.body.meta.tags[0]).not.toContain('<script>');
    expect(req.body.meta.tags[1]).toBe('safe');
    expect(req.body.meta.nested.deep).toContain('&lt;img');
    expect(req.body.meta.nested.deep).not.toContain('onerror=y');
  });

  it('should_leave_non_string_values_untouched', () => {
    req.body = { progress: 50, done: false, nothing: null };
    run();
    expect(req.body.progress).toBe(50);
    expect(req.body.done).toBe(false);
    expect(req.body.nothing).toBeNull();
  });

  it('should_sanitize_query_and_params_as_well', () => {
    req.query = { search: '<script>q</script>' };
    req.params = { id: '<script>p</script>' };
    run();
    expect(req.query.search).not.toContain('<script>');
    expect(req.params.id).not.toContain('<script>');
  });

  it('should_not_crash_when_body_is_missing', () => {
    req = {};
    expect(() => run()).not.toThrow();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
