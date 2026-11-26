/**
 * Connectivity smoke test for the Moonshot endpoint used by kimi_chat:
 * a bad bearer token must come back as a JSON 401, which proves DNS/TLS/HTTP
 * to api.moonshot.cn works and that error bodies are parseable.
 */
import { internal } from '../index.js';

const { requestText } = internal;
const response = await requestText({
  url: 'https://api.moonshot.cn/v1/models',
  headers: { authorization: 'Bearer kimi-bridge-connectivity-probe' },
  timeoutMs: 20000,
  maxBytes: 65536,
});
console.log(`status=${response.status}`);
console.log(response.text.slice(0, 400));
if (response.status !== 401) {
  console.error('expected HTTP 401 from a bad token');
  process.exit(1);
}
console.log('\nmoonshot endpoint reachable');
