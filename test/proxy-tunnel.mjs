/**
 * Verifies both proxy paths (CONNECT for https, absolute-URI for http) against
 * a throwaway local proxy, so the proxy code is exercised without a VPN client.
 */
import net from 'node:net';
import assert from 'node:assert/strict';
import { internal } from '../index.js';

const { parseProxyAddress, requestText } = internal;

const proxyServer = net.createServer((socket) => {
  let buffered = Buffer.alloc(0);
  const onData = (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    const end = buffered.indexOf('\r\n\r\n');
    if (end < 0) {
      if (buffered.length > 65536) socket.destroy();
      return;
    }
    socket.removeListener('data', onData);
    const head = buffered.subarray(0, end).toString('latin1');
    const body = buffered.subarray(end + 4);
    const lines = head.split('\r\n');
    const requestLine = lines[0];

    if (/^CONNECT\s/i.test(requestLine)) {
      const match = /^CONNECT\s+([^:\s]+):(\d+)\s+HTTP\/1\.[01]/i.exec(requestLine);
      if (!match) {
        socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        return;
      }
      const target = net.connect({ host: match[1], port: Number(match[2]) });
      target.once('connect', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (body.length > 0) target.write(body);
        target.pipe(socket).pipe(target);
      });
      target.once('error', () => socket.destroy());
      return;
    }

    const match = /^([A-Z]+)\s+(https?:\/\/[^\s]+)\s+HTTP\/1\.[01]/i.exec(requestLine);
    if (!match) {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const url = new URL(match[2]);
    const target = net.connect({ host: url.hostname, port: Number(url.port) || 80 });
    target.once('connect', () => {
      const rest = lines.slice(1).filter((line) => !/^proxy-connection:/i.test(line)).join('\r\n');
      target.write(`${match[1]} ${url.pathname}${url.search} HTTP/1.1\r\n${rest}\r\n\r\n`);
      if (body.length > 0) target.write(body);
      target.pipe(socket).pipe(target);
    });
    target.once('error', () => socket.destroy());
  };
  socket.on('data', onData);
  socket.on('error', () => undefined);
});

await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
const { port } = proxyServer.address();
const proxy = parseProxyAddress(`127.0.0.1:${port}`);
assert.ok(proxy, 'proxy parsed');

try {
  const secure = await requestText({
    url: 'https://www.baidu.com',
    proxy,
    timeoutMs: 20000,
    maxBytes: 131072,
  });
  assert.equal(secure.status, 200);
  assert.ok(secure.text.includes('<html') || secure.text.includes('<HTML'));
  console.log(`ok   CONNECT tunnel via 127.0.0.1:${port} → HTTP ${secure.status}, ${secure.text.length} bytes`);

  const plain = await requestText({
    url: 'http://www.baidu.com',
    proxy,
    timeoutMs: 20000,
    maxBytes: 65536,
  });
  assert.ok(plain.status === 200 || (plain.status >= 300 && plain.status < 400));
  console.log(`ok   plain HTTP through proxy → HTTP ${plain.status}, ${plain.text.length} bytes`);
} finally {
  proxyServer.close();
}
console.log('\nproxy tunnel tests passed');
