'use strict';

const zlib = require('zlib');

const COMPRESSIBLE_RE = /^(?:application\/(?:json|javascript|xml|x-javascript)|text\/(?!event-stream)|image\/svg\+xml)/i;
const MIN_BYTES = 1024;

/**
 * Zero-dependency HTTP compression middleware using Node's native zlib.
 * Prefers Brotli (quality 4 — high throughput / small payload) over Gzip (level 6).
 * Skips SSE streams, binary assets, already-encoded responses, and tiny payloads (<1KB).
 */
function compressionMiddleware(req, res, next) {
  if (req.method === 'HEAD') return next();

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const encoding = /\bbr\b/i.test(acceptEncoding)
    ? 'br'
    : /\bgzip\b/i.test(acceptEncoding)
      ? 'gzip'
      : null;

  if (!encoding) return next();

  const origWrite = res.write;
  const origEnd = res.end;
  const chunks = [];
  let decided = false;
  let shouldCompress = false;

  const decide = (firstChunk) => {
    decided = true;
    res.append?.('Vary', 'Accept-Encoding');

    if (
      res.statusCode === 204 ||
      res.statusCode === 304 ||
      res.getHeader('Content-Encoding')
    ) {
      return false;
    }

    const contentType = String(res.getHeader('Content-Type') || '');
    if (!COMPRESSIBLE_RE.test(contentType)) return false;

    const declaredLen = Number(res.getHeader('Content-Length'));
    if (Number.isFinite(declaredLen) && declaredLen < MIN_BYTES) return false;

    if (!Number.isFinite(declaredLen) && firstChunk !== undefined) {
      const len = Buffer.isBuffer(firstChunk) ? firstChunk.length : Buffer.byteLength(String(firstChunk));
      if (len < MIN_BYTES) return false;
    }

    return true;
  };

  res.write = function (chunk, enc, cb) {
    if (!decided) {
      // Streaming responses (e.g. SSE/large downloads) bypass buffering if non-compressible
      const contentType = String(res.getHeader('Content-Type') || '');
      if (/event-stream/i.test(contentType)) {
        decided = true;
        shouldCompress = false;
        return origWrite.call(res, chunk, enc, cb);
      }
      // Only buffer single-shot JSON/text; pass chunked streams through untouched
      shouldCompress = false;
      decided = true;
      return origWrite.call(res, chunk, enc, cb);
    }
    if (shouldCompress) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, enc));
      if (typeof cb === 'function') cb();
      return true;
    }
    return origWrite.call(res, chunk, enc, cb);
  };

  res.end = function (chunk, enc, cb) {
    if (decided) {
      return origEnd.call(res, chunk, enc, cb);
    }

    if (!decide(chunk)) {
      return origEnd.call(res, chunk, enc, cb);
    }

    const payload = chunk === undefined || chunk === null
      ? Buffer.alloc(0)
      : Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(String(chunk), typeof enc === 'string' ? enc : 'utf8');

    if (payload.length < MIN_BYTES) {
      return origEnd.call(res, chunk, enc, cb);
    }

    const callback = (err, compressed) => {
      if (err || !compressed || compressed.length >= payload.length) {
        return origEnd.call(res, payload, undefined, typeof enc === 'function' ? enc : cb);
      }
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Length', compressed.length);
      res.removeHeader('ETag'); // Strong ETags differ after content encoding; weak ETags handled before send
      return origEnd.call(res, compressed, undefined, typeof enc === 'function' ? enc : cb);
    };

    if (encoding === 'br') {
      zlib.brotliCompress(
        payload,
        {
          params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
            [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
          },
        },
        callback
      );
    } else {
      zlib.gzip(payload, { level: 6 }, callback);
    }
    return res;
  };

  next();
}

module.exports = compressionMiddleware;
