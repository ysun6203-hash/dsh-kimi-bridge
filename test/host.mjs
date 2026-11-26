/**
 * Workspace test harness for the Haiku-speed parts of Kimi Bridge:
 * HTML conversion, proxy parsing, the CONNECT tunnel, and (when a local
 * proxy is up) a real exit-IP round trip. No credentials are needed.
 */
import assert from 'node:assert/strict';
import { internal } from '../index.js';

const { parseProxyAddress, htmlToText, requestText, findLocalProxy, envProxyUrl } = internal;

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test('parseProxyAddress accepts bare host:port and userinfo', () => {
  const bare = parseProxyAddress('127.0.0.1:7890');
  assert.equal(bare.host, '127.0.0.1');
  assert.equal(bare.port, 7890);
  assert.equal(bare.label, 'http://127.0.0.1:7890');
  const authed = parseProxyAddress('http://u:p@10.0.0.2:1080');
  assert.equal(authed.port, 1080);
  assert.ok(authed.auth.startsWith('Basic '));
  assert.equal(parseProxyAddress('socks5://127.0.0.1:1080'), null);
  assert.equal(parseProxyAddress(''), null);
  assert.equal(parseProxyAddress('not a url'), null);
});

test('htmlToText strips scripts and keeps structure', () => {
  const html = `<html><head><title>标题</title><style>.x{color:red}</style></head>
    <body><h1>Hello &amp; 世界</h1><script>alert(1)</script>
    <p>第一段<br>换行</p><ul><li>甲</li><li>乙</li></ul></body></html>`;
  const text = htmlToText(html, 'text');
  assert.ok(!text.includes('alert(1)'));
  assert.ok(text.includes('Hello & 世界'));
  assert.ok(text.includes('第一段'));
  assert.ok(text.includes('换行'));
  assert.ok(text.includes('甲'));
  assert.ok(text.includes('乙'));
  const markdown = htmlToText(html, 'markdown');
  assert.ok(markdown.includes('# Hello & 世界'));
  assert.ok(markdown.includes('- 甲'));
});

test('htmlToText renders links and bold in markdown', () => {
  const html = '<p>看 <a href="https://example.com/x">这里</a> 和 <strong>重点</strong></p>';
  const markdown = htmlToText(html, 'markdown');
  assert.ok(markdown.includes('[这里](https://example.com/x)'));
  assert.ok(markdown.includes('**重点**'));
});

test('requestText follows a direct HTTPS request', async () => {
  const response = await requestText({
    url: 'https://www.baidu.com',
    timeoutMs: 15000,
    maxBytes: 65536,
  });
  assert.equal(response.status, 200);
  assert.ok(response.text.includes('</html>') || response.text.length > 100);
});

test('CONNECT tunnel through the detected local proxy when present', async () => {
  const proxy = await findLocalProxy();
  if (!proxy) {
    console.log('  (skipped: no local proxy on common ports)');
    return;
  }
  console.log(`  using ${proxy.label} (env=${envProxyUrl() || 'none'})`);
  const response = await requestText({
    url: 'https://api.ipify.org?format=json',
    proxy,
    timeoutMs: 15000,
    maxBytes: 4096,
  });
  assert.equal(response.status, 200);
  const data = JSON.parse(response.text);
  assert.ok(typeof data.ip === 'string' && data.ip.length > 0);
});

let failed = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 3).join('\n     ') : error}`);
  }
}
if (failed > 0) {
  console.error(`\n${failed}/${tests.length} failed`);
  process.exit(1);
}
console.log(`\n${tests.length}/${tests.length} passed`);
