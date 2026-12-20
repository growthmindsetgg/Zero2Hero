// HTTP request guards (server/guards.js): read-only public access, visitor identity, static paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { isPublic, fromLocalPage, clientIp, staticPath } from './guards.js';

const req = (remote, headers = {}) => ({ socket: { remoteAddress: remote }, headers });

test('relayed or remote requests are public', () => {
  assert.equal(isPublic(req('127.0.0.1')), false);
  assert.equal(isPublic(req('::1')), false);
  assert.equal(isPublic(req('127.0.0.1', { 'cf-connecting-ip': '1.2.3.4' })), true);
  assert.equal(isPublic(req('127.0.0.1', { 'x-forwarded-for': '1.2.3.4' })), true);
  assert.equal(isPublic(req('192.168.1.20')), true);
  assert.equal(isPublic(req('192.168.1.20', { host: '127.0.0.1' })), true); // a header can't make it local
});

test('changes must come from a local page: no other site, no rebound DNS name', () => {
  assert.equal(fromLocalPage(req('127.0.0.1', { host: '127.0.0.1:8787' })), true);
  assert.equal(fromLocalPage(req('127.0.0.1', { host: 'localhost:8787', origin: 'http://localhost:5173' })), true);
  assert.equal(fromLocalPage(req('127.0.0.1', { host: '127.0.0.1:8787', origin: 'https://evil.example' })), false);
  assert.equal(fromLocalPage(req('127.0.0.1', { host: '127.0.0.1:8787', origin: 'null' })), false);
  assert.equal(fromLocalPage(req('127.0.0.1', { host: 'rebind.evil.example:8787' })), false);
  assert.equal(fromLocalPage(req('127.0.0.1', {})), false);
});

test('visitor address: cf-connecting-ip only through the local tunnel', () => {
  assert.equal(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '1.2.3.4' })), '1.2.3.4');
  assert.equal(clientIp(req('203.0.113.9', { 'cf-connecting-ip': '1.2.3.4' })), '203.0.113.9'); // spoofed from outside
  assert.equal(clientIp(req('127.0.0.1')), '127.0.0.1');
  // docker-compose: requests come from the cloudflared container's private address
  assert.equal(clientIp(req('172.18.0.3', { 'cf-connecting-ip': '5.6.7.8' })), '5.6.7.8');
  assert.equal(clientIp(req('::ffff:10.0.0.5', { 'cf-connecting-ip': '5.6.7.8' })), '5.6.7.8');
  assert.equal(clientIp(req('172.32.0.1', { 'cf-connecting-ip': '5.6.7.8' })), '172.32.0.1'); // not private
  // still public (read-only) either way
  assert.equal(isPublic(req('172.18.0.3', { 'cf-connecting-ip': '5.6.7.8' })), true);
});

test('static paths stay inside the site folder', () => {
  const root = resolve('web', 'dist');
  assert.equal(staticPath(root, '/'), root + sep + 'index.html');
  assert.equal(staticPath(root, '/assets/index-abc.js'), resolve(root, 'assets', 'index-abc.js'));
  for (const bad of ['/../package.json', '/%2e%2e/package.json', '/%2e%2e%2fpackage.json', '/..%5c..%5cpackage.json', '/assets/../../server/db.js', '/..%2f..%2f..%2fWindows%2fwin.ini']) {
    assert.equal(staticPath(root, bad), null, bad);
  }
  assert.equal(staticPath(root, '/%00'), null); // NUL byte
  assert.equal(staticPath(root, '/%E0%A4%A'), null); // malformed escape
});
