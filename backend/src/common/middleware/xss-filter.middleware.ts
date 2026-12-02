import { BadRequestException, Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';

/**
 * XSS Protection Middleware — validate-only (PM ruling 2026-12-01 11:39).
 *
 * Single-rewrite-point principle: this middleware NEVER rewrites content.
 * It REJECTS (400) requests carrying script-class payloads; escaping is the
 * output layer's responsibility (§2.3). Clean input passes through byte-for-byte
 * untouched — null stays null (null=clear semantics preserved), '' stays ''.
 */

/** Script-class payload signatures (kept tight to avoid false positives) */
const XSS_SIGNATURES: RegExp[] = [
  /<\s*script\b/i, // <script ...> / <ScRiPt>
  /<\s*\/\s*script\s*>/i, // </script>
  /<\s*(?:iframe|object|embed|base|meta|link)\b/i, // dangerous tags in tag form
  /<\s*[a-z][^>]*\bon[a-z]+\s*=/i, // inline event handler inside a tag: <img onerror=...>
  /(?:href|src|action|formaction|data|xlink:href)\s*=\s*["']?\s*(?:java|vb)\s*script\s*:/i, // URI attrs
  /(?:java|vb)\s*script\s*:/i, // bare script protocol
];

@Injectable()
export class XssFilterMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    // Security headers (defense-in-depth at HTTP layer)
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');

    // Scan first, reject before any handler sees the payload
    for (const section of ['body', 'query', 'params'] as const) {
      const payload = req[section];
      if (payload && typeof payload === 'object') {
        const hit = this.findXss(payload, section);
        if (hit) {
          throw new BadRequestException({
            message: `Potentially unsafe content rejected (XSS payload in ${hit.path})`,
            error: {
              code: 'XSS_REJECTED',
              message: '请求包含不安全的内容，已被拒绝',
              details: [{ field: 'input', message: hit.path }],
            },
          });
        }
      }
    }

    next();
  }

  /** Depth-first scan; strict null-safety (null/undefined never touched) */
  private findXss(obj: unknown, path: string): { path: string } | null {
    if (obj === null || obj === undefined) return null;
    if (typeof obj === 'string') {
      return XSS_SIGNATURES.some((re) => re.test(obj)) ? { path } : null;
    }
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        const hit = this.findXss(obj[i], `${path}[${i}]`);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof obj === 'object') {
      for (const [key, value] of Object.entries(obj)) {
        const hit = this.findXss(value, path ? `${path}.${key}` : key);
        if (hit) return hit;
      }
    }
    return null;
  }
}
