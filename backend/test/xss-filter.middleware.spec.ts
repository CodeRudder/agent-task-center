import { BadRequestException } from '@nestjs/common';
import { XssFilterMiddleware } from '../src/common/middleware/xss-filter.middleware';
import { Request, Response } from 'express';

/**
 * PM ruling 2026-12-01: input middleware is validate-only (detect -> 400, no rewriting).
 * Escaping belongs to the output layer. Covers the two P2 holes found on the old
 * sanitize-style middleware (array strings, unquoted handlers) as reject cases,
 * plus null-preservation and anti-false-positive locks.
 */
describe('XssFilterMiddleware (validate-only)', () => {
  let middleware: XssFilterMiddleware;
  let req: Partial<Request> & { body?: any; query?: any; params?: any };
  let setHeader: jest.Mock;
  let next: jest.Mock;

  beforeEach(() => {
    middleware = new XssFilterMiddleware();
    req = { body: {}, query: {}, params: {} };
    setHeader = jest.fn();
    next = jest.fn();
  });

  const run = () => middleware.use(req as Request, { setHeader } as unknown as Response, next);

  it('should_set_security_headers_and_call_next_for_clean_input', () => {
    run();
    expect(setHeader).toHaveBeenCalledWith('X-XSS-Protection', '1; mode=block');
    expect(setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('should_400_when_body_contains_script_tag', () => {
    req.body = { title: 'hello<script>alert(1)</script>' };
    expect(() => run()).toThrow(BadRequestException);
    expect(next).not.toHaveBeenCalled();
  });

  it('should_400_on_script_tag_case_variants', () => {
    for (const payload of ['<SCRIPT>x</SCRIPT>', '<ScRiPt src=x>', '</script>']) {
      req.body = { title: payload };
      expect(() => run()).toThrow(BadRequestException);
    }
  });

  it('should_400_on_javascript_and_vbscript_protocols', () => {
    req.body = { title: 'javascript:alert(1)' };
    expect(() => run()).toThrow(BadRequestException);
    req.body = { title: 'vbscript:msgbox' };
    expect(() => run()).toThrow(BadRequestException);
  });

  it('should_400_on_inline_event_handler_inside_tag_including_unquoted', () => {
    // covers the old unquoted-handler hole: onerror=y (no quotes)
    req.body = { title: '<img src=x onerror=y>' };
    expect(() => run()).toThrow(BadRequestException);
    req.body = { title: '<body onload="steal()">' };
    expect(() => run()).toThrow(BadRequestException);
  });

  it('should_400_on_script_uri_in_attribute_form', () => {
    req.body = { title: '<a href="javascript:alert(1)">x</a>' };
    expect(() => run()).toThrow(BadRequestException);
    req.body = { title: "<a href='JaVaScRiPt:alert(1)'>x</a>" };
    expect(() => run()).toThrow(BadRequestException);
  });

  it('should_400_when_payload_hides_inside_array_element', () => {
    // P2 hole #1 regression lock: array strings are scanned too
    req.body = { tags: ['safe', '<script>x</script>'] };
    expect(() => run()).toThrow(BadRequestException);
  });

  it('should_400_when_payload_hides_in_nested_object_query_or_params', () => {
    req.body = { meta: { nested: { deep: '<iframe src=//evil>' } } };
    expect(() => run()).toThrow(BadRequestException);
    req = { body: {}, query: { search: '<script>q</script>' }, params: {} };
    expect(() => run()).toThrow(BadRequestException);
    req = { body: {}, query: {}, params: { id: 'javascript:x' } };
    expect(() => run()).toThrow(BadRequestException);
  });

  it('should_not_modify_clean_input_byte_for_byte', () => {
    const body = {
      title: 'Fix login flow',
      description: 'a > b and 5 < 6 & true',
      date: '2026/12/31',
      count: 3,
      done: false,
      nothing: null,
    };
    req.body = body;
    run();
    // validate-only: zero mutation (single-rewrite-point principle)
    expect(req.body).toBe(body);
    expect(req.body.title).toBe('Fix login flow');
    expect(req.body.description).toBe('a > b and 5 < 6 & true');
    expect(req.body.date).toBe('2026/12/31');
    expect(req.body.nothing).toBeNull();
  });

  it('should_preserve_null_and_empty_string_as_distinct_semantics', () => {
    // Architect rule: null (= clear) and '' (= empty content) must never be coerced
    req.body = { description: null, title: '' };
    expect(() => run()).not.toThrow();
    expect(req.body.description).toBeNull();
    expect(req.body.title).toBe('');
  });

  it('should_not_reject_benign_text_mentioning_js_concepts', () => {
    // anti-false-positive locks: plain words / config-like values pass untouched
    req.body = { title: 'Learn javascript closures', body: 'constant=5 and onerror without tag' };
    expect(() => run()).not.toThrow();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('should_not_crash_when_body_missing', () => {
    req = {};
    expect(() => run()).not.toThrow();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
