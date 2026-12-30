'use strict';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const zlib = require('zlib');
const express = require('express');
const compressionMiddleware = require('../middleware/compressionMiddleware');

describe('compressionMiddleware', () => {
  const app = express();
  app.use(compressionMiddleware);

  const bigJson = { items: Array.from({ length: 80 }, (_, i) => ({ id: i, title: `Notes item number ${i}` })) };
  app.get('/big', (req, res) => res.json(bigJson));
  app.get('/small', (req, res) => res.json({ ok: true }));
  app.get('/sse', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write('data: {"text":"hello"}\n\n');
    res.end();
  });

  const server = http.createServer(app);
  let baseUrl;

  const ready = new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  after(() => server.close());

  function rawGet(urlPath, headers = {}) {
    return new Promise((resolve, reject) => {
      http.get(baseUrl + urlPath, { headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', reject);
    });
  }

  it('compresses JSON >= 1KB with Brotli when accepted', async () => {
    await ready;
    const res = await rawGet('/big', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'br');
    const decoded = JSON.parse(zlib.brotliDecompressSync(res.body).toString('utf8'));
    assert.equal(decoded.items.length, 80);
    assert.ok(res.body.length < JSON.stringify(bigJson).length);
  });

  it('falls back to Gzip when Brotli is not accepted', async () => {
    await ready;
    const res = await rawGet('/big', { 'Accept-Encoding': 'gzip' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], 'gzip');
    const decoded = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
    assert.equal(decoded.items.length, 80);
  });

  it('skips small JSON payloads (< 1KB)', async () => {
    await ready;
    const res = await rawGet('/small', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
  });

  it('bypasses Server-Sent Events (text/event-stream)', async () => {
    await ready;
    const res = await rawGet('/sse', { 'Accept-Encoding': 'br, gzip' });
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.match(res.body.toString('utf8'), /data: \{"text":"hello"\}/);
  });
});
