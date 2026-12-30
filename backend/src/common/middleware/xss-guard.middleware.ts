import { BadRequestException, Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

/**
 * XSS Guard Middleware — reject-mode "模式A" (PM ruling, P2 task 2, 2026-12-08).
 *
 * Supersedes XssFilterMiddleware: scope is contracted to WRITE-method JSON
 * bodies only (POST/PUT/PATCH + application/json). GET query strings, path
 * params, multipart uploads and non-JSON content types pass through untouched.
 *
 * Single-rewrite-point principle preserved: this middleware NEVER rewrites
 * content. It REJECTS (400) requests whose body carries XSS vector payloads;
 * clean input flows to the handler byte-for-byte (null stays null, '' stays '').
 *
 * Detection = vector-signature based, NOT bare-`<`/`>` sniffing: every string
 * value is first normalized through a decode-to-stable loop (HTML entities +
 * URL %XX + \uXXXX/\xXX escapes, at most 2 rounds against double-encoding),
 * then matched against vector signatures. Plain math (`3 < 5 && 7 > 2`) and
 * entity-bearing document text decode to nothing dangerous and pass 200.
 *
 * BUG-2026-12-03-04 closure: rejection copy references the LIVE field domain
 * via the dynamic hit path (e.g. body.title) — the retired body.name domain
 * must never reappear in copy.
 *
 * Precision ruling (v1.2 candidate, 2026-12-12 PM directive): the former bare
 * `(java|vb)script:` catch-all over-rejected legitimate prose — a task title
 * like "JavaScript: The Definitive Guide" was killed wholesale (the modern
 * equivalent of the legacy name-field whole-string wipe). The protocol check
 * is now precise: scheme-position values and URI-bearing attribute contexts
 * still reject; mid-string prose passes. The 400 + XSS_REJECTED + details.path
 * (+ details.vector) contract is unchanged.
 */

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH']);

const MAX_DECODE_ROUNDS = 2; // 防双层编码: decode loop bounded
const MAX_DEPTH = 20; // traversal bound against pathological nesting

/**
 * POST/PUT/PATCH routes whose @Body is legitimately optional or absent
 * (audit 2026-12-08 across all write routes). These are exempt from the
 * BODY_REQUIRED gate — but their bodies (when present) are still XSS-scanned.
 */
export const BODY_OPTIONAL_ROUTES: RegExp[] = [
  /\/notifications\/read-all$/, // POST read-all: no @Body declared
  /\/notifications\/[^/]+\/read$/, // POST mark single read: no @Body declared
  /\/agents\/[^/]+\/api-token$/, // token mint: optional { expiresInDays }
  /\/agents\/[^/]+\/api-token\/regenerate$/, // token rotate: optional body
  /\/agent\/tasks\/[^/]+\/start$/, // agent start-task: no @Body declared
  /\/admin\/attachments\/orphans\/sweep$/, // sweeper: optional { dryRun }
];

const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

interface XssHit {
  path: string;
  vector: string;
}

/**
 * XSS vector signatures, evaluated on raw AND decoded forms of each value.
 * Kept name-based so 400 copy can name the class (details.vector).
 */
const XSS_VECTORS: Array<{ name: string; pattern: RegExp }> = [
  // Dangerous element tags, open or closing form: <script>, </script>, <svg, <iframe...
  { name: 'dangerous_tag', pattern: /<\s*\/?\s*(?:script|iframe|svg|object|embed|base|meta|link|form|math)\b/i },
  // Inline event handler INSIDE a tag: <img src=x onerror=alert(1)> (quoted or bare)
  { name: 'event_handler_in_tag', pattern: /<[^>]*\bon[a-z]+\s*=/i },
  // Attribute-breakout handler without a tag: onerror=alert(1), "onmouseover="alert('x')
  // Value must look executable — plain `online=true` must NOT trip this.
  {
    name: 'event_handler_bare',
    pattern: new RegExp(
      String.raw`\bon[a-z]+\s*=\s*["'\`]?\s*(?:alert|confirm|prompt|eval|Function|atob|btoa|fetch|setTimeout|setInterval|console|window|document|location|top|parent|self|globalThis|javascript)\b`,
      'i',
    ),
  },
  // script/vbscript protocol at URI-scheme position (value STARTS with the scheme)
  // — precision carve-out: the colon must be followed by NON-whitespace, so the
  // prose title "JavaScript: The Definitive Guide" (": The..." after the scheme)
  // passes while executable URIs ("javascript:alert(1)") still reject. `&colon;`
  // never decodes here (absent from NAMED_ENTITIES), hence the literal alternative.
  { name: 'script_protocol_uri_scheme', pattern: /^\s*(?:java|vb)\s*script\s*(:|&colon;)(?!\s)/i },
  // script/vbscript protocol inside a URI-bearing attribute of a tag
  // — protocol core tolerates \s INSIDE the name: `jav&#x0A;ascript:` decodes to
  // "jav\nascript" (the decoded line break sits between jav and a, not after java).
  // attr separator accepts literal &colon; (decode pipeline leaves it intact — not in NAMED_ENTITIES).
  { name: 'script_protocol_uri_attr', pattern: /(?:href|src|action|formaction|xlink:href|poster|background)\s*=\s*["']?\s*(?:jav\s*a|vb)\s*script\s*(:|&colon;)/i },
  // data:text/html payloads
  { name: 'data_html_uri', pattern: /data\s*:\s*text\s*\/\s*html/i },
  // eval(...) call
  { name: 'eval_call', pattern: /\beval\s*\(/i },
  // CSS expression(): style context (width:expression(...)) or executable argument
  { name: 'css_expression', pattern: /(?:[:=]|["'`])\s*expression\s*\(|\bexpression\s*\(\s*(?:alert|confirm|prompt|eval|window|document|location|atob)\b/i },
];

/** Single-pass HTML entity decode (&amp;lt; -> &lt;, layered rounds finish the job) */
function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));?/g,
    (match, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      let code: number | undefined;
      if (hex !== undefined) code = parseInt(hex, 16);
      else if (dec !== undefined) code = parseInt(dec, 10);
      else {
        const named = NAMED_ENTITIES[(name as string).toLowerCase()];
        return named !== undefined ? named : match;
      }
      if (code === undefined || !Number.isFinite(code) || code < 1 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    },
  );
}

/** URL percent-decode; malformed sequences keep the original string */
function decodeUrl(s: string): string {
  if (!s.includes('%')) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** JS unicode/hex escape decode (\u003c / \x3c / \u{3c}) */
function decodeJsEscapes(s: string): string {
  if (!s.includes('\\')) return s;
  const fromHex = (hex: string): string => {
    const code = parseInt(hex, 16);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  };
  return s
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, h) => fromHex(h))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => fromHex(h))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => fromHex(h));
}

/**
 * Decode-to-stable loop: each round applies entity + JS-escape + URL decode.
 * Bounded at MAX_DECODE_ROUNDS so double-encoded payloads still surface while
 * the loop can never spin.
 */
function decodeVariants(raw: string): string[] {
  const variants = [raw];
  let current = raw;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round++) {
    const next = decodeUrl(decodeJsEscapes(decodeEntities(current)));
    if (next === current) break;
    variants.push(next);
    current = next;
  }
  return variants;
}

function matchVector(value: string): string | null {
  const variants = decodeVariants(value);
  for (const variant of variants) {
    for (const vector of XSS_VECTORS) {
      if (vector.pattern.test(variant)) return vector.name;
    }
  }
  return null;
}

@Injectable()
export class XssGuardMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    // Security headers (defense-in-depth at HTTP layer, every response)
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');

    const method = (req.method ?? '').toUpperCase();
    if (!WRITE_METHODS.has(method)) return next(); // contract: write bodies only

    const contentType = (req.headers?.['content-type'] as string) ?? '';
    if (contentType.includes('multipart/form-data')) return next(); // upload boundary handled elsewhere

    const body: unknown = req.body;
    const isObjectBody = body !== null && body !== undefined && typeof body === 'object';

    if (!isObjectBody) {
      // BODY_REQUIRED gate: an absent body previously reached the service layer
      // as undefined and blew up as a 500 (BUG-2026-12-08-01, e.g. POST
      // /tasks/:id/comments). Structured 400 instead, honoring the
      // bodyless-route whitelist. Applies regardless of content-type: the
      // endpoint requires a JSON body either way.
      if (BODY_OPTIONAL_ROUTES.some((re) => re.test(req.path ?? ''))) return next();
      throw new BadRequestException({
        message: 'BODY_REQUIRED: request body is required (missing or non-object JSON body)',
        error: {
          code: 'BODY_REQUIRED',
          message: '请求体缺失：该端点要求JSON请求体（details.path指示body域）',
          details: { path: 'body' },
        },
      });
    }

    if (!contentType.includes('application/json')) return next(); // contract: XSS scan covers JSON bodies only
    if (!isObjectBody) return next(); // scan needs an object body

    const hit = this.findXss(body, 'body', 0);
    if (hit) {
      throw new BadRequestException({
        message: `Potentially unsafe content rejected (XSS payload in ${hit.path})`,
        error: {
          code: 'XSS_REJECTED',
          message: '请求包含不安全的内容，已被拒收（命中字段见details.path）',
          details: { path: hit.path, vector: hit.vector },
        },
      });
    }
    return next();
  }

  /** Depth-first scan over string values; strict null-safety (null/undefined never touched) */
  private findXss(value: unknown, path: string, depth: number): XssHit | null {
    if (value === null || value === undefined || depth > MAX_DEPTH) return null;
    if (typeof value === 'string') {
      const vector = matchVector(value);
      return vector ? { path, vector } : null;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const hit = this.findXss(value[i], `${path}[${i}]`, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        const hit = this.findXss(child, path ? `${path}.${key}` : key, depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  }
}
