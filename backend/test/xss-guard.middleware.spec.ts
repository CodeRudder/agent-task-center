import { BadRequestException } from '@nestjs/common';
import { XssGuardMiddleware } from '../src/common/middleware/xss-guard.middleware';
import { Request, Response } from 'express';

/**
 * P2 task 2 / PM ruling "模式A": hit payload -> 400 structured reject.
 * Scope: WRITE-method JSON bodies ONLY — GET query must pass (对照组),
 * vector-signature detection (bare < / > is NOT a hit), decode-then-detect
 * (entity / URL / double-encoding / unicode escapes), field location in
 * details.path (BUG-2026-12-03-04 closure: copy references the live domain,
 * never the retired body.name).
 */
describe('XssGuardMiddleware (模式A reject, write-body scope)', () => {
  let middleware: XssGuardMiddleware;
  let req: Partial<Request> & { body?: any; query?: any; headers?: any; path?: string };
  let setHeader: jest.Mock;
  let next: jest.Mock;

  beforeEach(() => {
    middleware = new XssGuardMiddleware();
    req = { method: 'POST', body: {}, query: {}, headers: { 'content-type': 'application/json' } };
    setHeader = jest.fn();
    next = jest.fn();
  });

  const run = () => middleware.use(req as Request, { setHeader } as unknown as Response, next);

  /** assert 400 reject with field location; never the retired body.name domain */
  const expectReject = (expectedPath: string) => {
    expect(() => run()).toThrow(BadRequestException);
    expect(next).not.toHaveBeenCalled();
    try {
      run();
    } catch (e) {
      const resp = (e as BadRequestException).getResponse() as any;
      expect(resp.message).toContain(`XSS payload in ${expectedPath}`);
      expect(resp.message).not.toContain('body.name'); // BUG-2026-12-03-04: 旧域不得复发
      expect(resp.error.code).toBe('XSS_REJECTED');
      expect(resp.error.details.path).toBe(expectedPath);
      expect(resp.error.details.vector).toBeTruthy();
    }
  };

  /** assert pass-through, body untouched (validate-only invariant) */
  const expectPass = () => {
    run();
    expect(next).toHaveBeenCalledTimes(1);
  };

  it('should_set_security_headers_and_pass_clean_json_body', () => {
    req.body = { title: 'Fix login flow', description: '正常中文描述 ✓' };
    expectPass();
    expect(setHeader).toHaveBeenCalledWith('X-XSS-Protection', '1; mode=block');
    expect(setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(setHeader).toHaveBeenCalledWith('X-Frame-Options', 'DENY');
    expect(req.body.title).toBe('Fix login flow'); // never rewritten
  });

  // ============ 攻击向量 15+类 (each -> 400 with field location) ============

  describe('script标签族', () => {
    it('should_400_on_plain_script_tag', () => {
      req.body = { title: 'hello<script>alert(1)</script>' };
      expectReject('body.title');
    });
    it('should_400_on_script_case_and_closing_variants', () => {
      for (const payload of ['<ScRiPt src=x>', '</script>', '<script/>']) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
    it('should_400_on_iframe_object_embed_meta_link_tags', () => {
      for (const payload of [
        '<iframe src=//evil>',
        '<object data="x">',
        '<embed src=//evil>',
        '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
        '<link rel=stylesheet href=//evil>',
      ]) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
    it('should_400_on_svg_tag', () => {
      req.body = { title: '<svg><circle/></svg>' };
      expectReject('body.title');
    });
    it('should_400_when_payload_hides_in_nested_object', () => {
      req.body = { meta: { comment: { deep: '<iframe src=//evil>' } } };
      expectReject('body.meta.comment.deep');
    });
    it('should_400_when_payload_hides_in_array_element', () => {
      req.body = { tags: ['safe', '<script>x</script>'] };
      expectReject('body.tags[1]');
    });
    // v1.2 precision regression: partial/unclosed tags must still reject
    it('should_400_on_unclosed_open_script_tag (v1.2 部分标签)', () => {
      req.body = { title: '<script src=//evil' };
      expectReject('body.title');
    });
    it('should_400_on_unclosed_closing_script_tag (v1.2 部分标签)', () => {
      req.body = { title: '</script' };
      expectReject('body.title');
    });
    it('should_400_on_svg_onload_shorthand (v1.2 部分标签)', () => {
      req.body = { title: '<svg/onload=alert(1)>' };
      expectReject('body.title');
    });
    it('should_400_on_split_nested_script_tags (v1.2 拆分嵌套)', () => {
      req.body = { title: '<scr<script>ipt>alert(1)</script>' };
      expectReject('body.title');
    });
  });

  describe('事件属性族', () => {
    it('should_400_on_event_handler_inside_tag_quoted_or_bare', () => {
      for (const payload of ['<img src=x onerror=alert(1)>', '<body onload="steal()">', "<a href=# onmouseover='track()'>"]) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
    it('should_400_on_attribute_breakout_handler_without_tag', () => {
      req.body = { title: '" onmouseover="alert(\'x\')' };
      expectReject('body.title');
      req.body = { title: 'onerror=alert(1)' };
      expectReject('body.title');
    });
  });

  describe('URI协议族', () => {
    it('should_400_on_javascript_and_vbscript_protocols', () => {
      for (const payload of ['javascript:alert(1)', '<a href="javascript:alert(1)">x</a>', "JaVaScRiPt:alert(1)", 'vbscript:msgbox']) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
    // v1.2 precision regression: entity-obfuscated protocol payloads
    it('should_400_on_entity_decoded_protocol_in_uri_attr (v1.2: &#x0A;解码后命中属性上下文)', () => {
      req.body = { title: '<a href="jav&#x0A;ascript:alert(1)">x</a>' };
      expectReject('body.title');
    });
    it('should_400_on_colon_entity_at_scheme_position (v1.2: &colon;不解码,字面命中scheme位)', () => {
      req.body = { title: 'javascript&colon;alert(1)' };
      expectReject('body.title');
    });
    it('should_400_on_colon_entity_in_uri_attr (v1.2 hardening注记1: &colon;字面命中属性上下文)', () => {
      req.body = { title: '<a href="javascript&colon;alert(1)">x</a>' };
      expectReject('body.title');
    });
    it('should_400_on_data_text_html_uri', () => {
      req.body = { title: 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==' };
      expectReject('body.title');
    });
  });

  describe('eval/expression族', () => {
    it('should_400_on_eval_call', () => {
      req.body = { title: 'eval(atob("YWxlcnQoMSk="))' };
      expectReject('body.title');
    });
    it('should_400_on_css_expression', () => {
      for (const payload of ['width:expression(alert(1))', 'expression(alert(1))']) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
  });

  describe('URL编码族', () => {
    it('should_400_on_url_encoded_script_tag', () => {
      req.body = { title: '%3Cscript%3Ealert(1)%3C%2Fscript%3E' };
      expectReject('body.title');
    });
    it('should_400_on_fully_url_encoded_javascript_protocol', () => {
      req.body = { title: '%6A%61%76%61%73%63%72%69%70%74%3Aalert(1)' };
      expectReject('body.title');
    });
  });

  describe('双层编码族', () => {
    it('should_400_on_double_url_encoded_script_tag', () => {
      req.body = { title: '%253Cscript%253Ealert(1)%253C%252Fscript%253E' };
      expectReject('body.title');
    });
    it('should_400_on_double_entity_encoded_script_tag', () => {
      req.body = { title: '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;' };
      expectReject('body.title');
    });
  });

  describe('实体混淆族', () => {
    it('should_400_on_named_entity_encoded_script_tag', () => {
      req.body = { title: '&lt;script&gt;alert(1)&lt;/script&gt;' };
      expectReject('body.title');
    });
    it('should_400_on_numeric_and_hex_entity_encoded_tags', () => {
      for (const payload of ['&#60;script&#62;alert(1)&#60;/script&#62;', '&#x3c;svg&#x3e;onload=alert(1)']) {
        req.body = { title: payload };
        expectReject('body.title');
      }
    });
    it('should_400_on_entity_encoded_event_handler', () => {
      req.body = { title: '&lt;img src=x onerror=alert(1)&gt;' };
      expectReject('body.title');
    });
  });

  describe('unicode转义族', () => {
    it('should_400_on_js_unicode_escaped_script_tag', () => {
      req.body = { title: '\\u003cscript\\u003ealert(1)\\u003c/script\\u003e' };
      expectReject('body.title');
    });
    it('should_400_on_hex_escaped_script_tag', () => {
      req.body = { title: '\\x3cscript\\x3ealert(1)\\x3c/script\\x3e' };
      expectReject('body.title');
    });
  });

  // ============ 对照组 (must pass 200直通) ============

  describe('对照组 (must NOT reject)', () => {
    it('should_pass_bare_math_comparison_3_lt_5', () => {
      req.body = { title: '3 < 5 && 7 > 2' };
      expectPass();
      expect(req.body.title).toBe('3 < 5 && 7 > 2');
    });
    it('should_pass_plain_document_text_with_html_entities', () => {
      req.body = { description: '规格 &lt; 100 &amp; 质量 &gt; 90 —— 含HTML实体的普通文档文本' };
      expectPass();
    });
    it('should_pass_chinese_and_emoji_text', () => {
      req.body = { title: '中文🚀🎯emoji文本 ✓ 小于号5＜8全角也安全' };
      expectPass();
    });
    it('should_pass_online_like_words_without_executable_value', () => {
      req.body = { filter: 'online=true', config: 'configuration=enabled, content=text' };
      expectPass();
    });
    it('should_pass_dev_doc_mentioning_expression_without_exec_arg', () => {
      req.body = { description: '正则 expression (see docs chapter 3)' };
      expectPass();
    });
    // v1.2 precision regression: script_protocol_uri 精确化后 prose 必须放行
    it('should_pass_prose_title_javascript_the_definitive_guide (v1.2核心验收: prose误伤解除)', () => {
      req.body = { title: 'JavaScript: The Definitive Guide' };
      expectPass();
      expect(req.body.title).toBe('JavaScript: The Definitive Guide'); // never rewritten
    });
    it('should_pass_chinese_prose_mentioning_vbscript_and_javascript (v1.2: 无scheme位)', () => {
      req.body = { title: 'vbscript 与 javascript 对比笔记' };
      expectPass();
    });
    it('should_pass_url_query_form_javascript_in_nested_body (v1.2: URL参数形态非URI属性上下文)', () => {
      req.body = { meta: { refer: 'https://example.com/?q=javascript:docs' } };
      expectPass();
    });
    it('should_pass_prose_with_colon_entity_literal (v1.2 hardening注记1: &colon;无scheme位无属性上下文,prose透传)', () => {
      req.body = { title: 'notes&colon; review draft' };
      expectPass();
      expect(req.body.title).toBe('notes&colon; review draft'); // never rewritten
    });

    it('should_pass_GET_request_even_with_payload_in_query (只拦写body)', () => {
      req.method = 'GET';
      req.query = { search: '<script>alert(1)</script>' };
      expectPass();
    });
    it('should_pass_GET_request_even_with_payload_in_body', () => {
      req.method = 'GET';
      req.body = { title: '<script>alert(1)</script>' };
      expectPass();
    });
    it('should_pass_multipart_upload_even_with_payload_fields', () => {
      req.body = { filename: '<script>alert(1)</script>' };
      req.headers = { 'content-type': 'multipart/form-data; boundary=----x' };
      expectPass();
    });
    it('should_pass_non_json_content_type', () => {
      req.headers = { 'content-type': 'text/plain' };
      req.body = { title: '<script>alert(1)</script>' }; // not a JSON write
      expectPass();
    });
  });
  describe('BODY_REQUIRED gate (write methods, missing body -> 400 not 500)', () => {
    const expectBodyRequired = () => {
      expect(() => run()).toThrow(BadRequestException);
      expect(next).not.toHaveBeenCalled();
      try {
        run();
      } catch (e) {
        const resp = (e as BadRequestException).getResponse() as any;
        expect(resp.error.code).toBe('BODY_REQUIRED');
        // P2-5 (QA观察项③): 可见文案携带code前缀，与错误码描述口径一致
        expect(resp.message).toContain('BODY_REQUIRED:');
        expect(resp.error.details.path).toBe('body');
      }
    };

    it('should_400_BODY_REQUIRED_on_comments_route_with_empty_body (BUG-2026-12-08-01 regression lock)', () => {
      req.path = '/api/v1/tasks/7c9e6679-7425-40de-944b-e07fc1f90ae7/comments';
      req.body = undefined; // express.json() leaves body undefined for empty payloads
      expectBodyRequired();
    });
    it('should_400_BODY_REQUIRED_on_null_body', () => {
      req.path = '/api/v1/tasks/7c9e6679-7425-40de-944b-e07fc1f90ae7/comments';
      req.body = null; // literal JSON null
      expectBodyRequired();
    });
    it('should_400_BODY_REQUIRED_on_primitive_body', () => {
      req.path = '/api/v1/tasks';
      req.body = 'oops'; // literal JSON string
      expectBodyRequired();
    });
    it('should_400_BODY_REQUIRED_on_missing_body_even_without_content_type_header', () => {
      req.path = '/api/v1/tasks/7c9e6679-7425-40de-944b-e07fc1f90ae7/comments';
      req.body = undefined;
      req.headers = {}; // curl-style no content-type
      expectBodyRequired();
    });
    it('should_pass_empty_object_body_through_to_validation_pipe', () => {
      // {} is an object: DTO validators own the 400 (content @IsNotEmpty), not this gate
      req.path = '/api/v1/tasks/7c9e6679-7425-40de-944b-e07fc1f90ae7/comments';
      req.body = {};
      expectPass();
    });
  });

  describe('bodyless-route whitelist (BODY_REQUIRED gate exempt, XSS scan still on)', () => {
    const uuid = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

    it.each([
      ['POST', `/api/v1/notifications/read-all`],
      ['POST', `/api/v1/notifications/${uuid}/read`],
      ['POST', `/api/v1/agents/${uuid}/api-token`],
      ['POST', `/api/v1/agents/${uuid}/api-token/regenerate`],
      ['POST', `/api/v1/agent/tasks/${uuid}/start`],
      ['POST', `/api/v1/admin/attachments/orphans/sweep`],
    ])('should_pass_missing_body_for_bodyless_route %s %s', (method: string, path: string) => {
      req.method = method;
      req.path = path;
      req.body = undefined;
      req.headers = {};
      expectPass();
    });

    it('should_STILL_scan_whitelisted_route_body_for_xss (whitelist skips only the gate)', () => {
      req.method = 'POST';
      req.path = '/api/v1/notifications/read-all';
      req.body = { extra: '<script>alert(1)</script>' };
      expectReject('body.extra');
    });
  });
});
