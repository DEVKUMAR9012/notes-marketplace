const mongoose = require('mongoose');

/**
 * Escapes special RegExp metacharacters in user input to prevent ReDoS
 * and MongoDB invalid-regex 500 errors.
 * Time: O(L), Space: O(L) where L = input length.
 */
exports.escapeRegex = (input = '') =>
  input == null ? '' : String(input).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Returns true if value is a valid 24-char MongoDB ObjectId.
 * Time: O(1), Space: O(1).
 */
exports.isValidObjectId = (id) =>
  typeof id === 'string'
    ? /^[0-9a-fA-F]{24}$/.test(id) && mongoose.Types.ObjectId.isValid(id)
    : mongoose.Types.ObjectId.isValid(id);

/**
 * Normalizes an email address for consistent DB lookup and storage.
 * Time: O(L), Space: O(L).
 */
exports.normalizeEmail = (email) =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

/**
 * Validates basic email format including modern TLDs (.site, .info, .tech, etc.)
 * and '+' subaddressing.
 * Time: O(L), Space: O(1).
 */
exports.isValidEmail = (email) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());

/**
 * Escapes HTML special characters to prevent XSS / HTML injection in emails.
 * Time: O(L), Space: O(L).
 */
const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
exports.escapeHtml = (value = '') =>
  String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

/**
 * Clamps a numeric query parameter to [min, max].
 * Time: O(1), Space: O(1).
 */
exports.clampInt = (val, fallback, min, max) => {
  const n = parseInt(val, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
};

/**
 * Validates an external fetch URL to reduce SSRF risk (allows http/https public hosts).
 * Time: O(L), Space: O(L).
 */
exports.isSafeRemoteUrl = (rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};
