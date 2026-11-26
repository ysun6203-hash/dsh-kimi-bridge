/**
 * Kimi Bridge · Host half.
 *
 * Two capabilities, one page:
 *   - kimi_chat / kimi_balance talk to the Moonshot open platform
 *     (https://api.moonshot.cn/v1), so Kimi becomes a second brain the model
 *     can consult mid-session at a known price.
 *   - vpn_fetch / vpn_probe reach the open web through a local HTTP proxy
 *     (Clash / v2rayN / mihomo mixed port), including exit-IP verification.
 *
 * The settings page shows the DSH wallet and the Kimi wallet together, which
 * is the number the user actually watches: one budget across both models.
 *
 * Host-only network code: a CONNECT tunnel is implemented on node:net +
 * node:tls so the bundle needs no dependency (the profile's undici is not
 * resolvable from a linked checkout).
 *
 * @module @local/kimi-bridge
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import zlib from 'node:zlib';

export const name = 'kimi-bridge';

/** Services the tools and the settings page cannot work without. */
export const inject = ['tools', 'webServer'];

const API_PREFIX = '/api/kimi-bridge';
const CREDENTIAL_KEY = 'kimi-bridge:api-key';
const DSH_HOME = process.env.DSH_HOME || join(homedir(), '.dsh');
const STATE_DIR = join(DSH_HOME, 'kimi-bridge');
const STATE_FILE = join(STATE_DIR, 'state.json');

const DEFAULT_CONFIG = Object.freeze({
  model: 'kimi-k3.1-pro',
  baseUrl: 'https://api.moonshot.cn/v1',
  proxy: '',
  temperature: 0.3,
  budget: 6.7,
});

/** Models known to exist on the platform; the live /v1/models list replaces them when available. */
const PRESET_MODELS = [
  'kimi-k3.1-pro',
  'kimi-k3.1-pro-highspeed',
  'kimi-k3',
  'moonshot-v1-8k',
  'moonshot-v1-32k',
  'moonshot-v1-128k',
  'kimi-k2-turbo-preview',
  'kimi-latest',
];

/** Local mixed/HTTP proxy ports worth probing when the user has not picked one. */
const COMMON_PROXY_PORTS = [7890, 7897, 10809, 1080, 8889, 2080, 10801];

const BALANCE_TTL_MS = 60_000;
const MODELS_TTL_MS = 10 * 60_000;
const PROXY_TTL_MS = 5 * 60_000;
const MAX_USAGE = 500;
const MAX_HTML_BYTES = 4 * 1024 * 1024;
const MAX_FETCH_CHARS = 60_000;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

/* -------------------------------------------------------------------------- */
/* State                                                                       */
/* -------------------------------------------------------------------------- */

function defaultState() {
  return { version: 1, config: { ...DEFAULT_CONFIG }, usage: [], baseline: null, updatedAt: 0 };
}

function clampNumber(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

function normalizeBaseUrl(value) {
  const text = cleanText(value, 300);
  if (text === '') return '';
  let url;
  try {
    url = new URL(text);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  return url.href.replace(/\/+$/, '');
}

function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  return {
    model: cleanText(source.model, 120) || DEFAULT_CONFIG.model,
    baseUrl: normalizeBaseUrl(source.baseUrl) || DEFAULT_CONFIG.baseUrl,
    proxy: cleanText(source.proxy, 200),
    temperature: clampNumber(source.temperature, 0, 2, DEFAULT_CONFIG.temperature),
    budget: clampNumber(source.budget, 0.01, 100000, DEFAULT_CONFIG.budget),
  };
}

function normalizeUsageEntry(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const usage = raw.usage !== null && typeof raw.usage === 'object' ? raw.usage : raw;
  const promptTokens = Number.isFinite(Number(usage.promptTokens)) ? Number(usage.promptTokens) : 0;
  const completionTokens = Number.isFinite(Number(usage.completionTokens)) ? Number(usage.completionTokens) : 0;
  return {
    at: Number.isFinite(Number(raw.at)) ? Number(raw.at) : Date.now(),
    model: cleanText(raw.model, 120) || 'unknown',
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    ms: Number.isFinite(Number(raw.ms)) ? Number(raw.ms) : 0,
    ok: raw.ok !== false,
    error: raw.ok === false ? cleanText(raw.error, 200) : '',
  };
}

function normalizeState(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const usage = Array.isArray(source.usage)
    ? source.usage.map(normalizeUsageEntry).filter(Boolean).slice(-MAX_USAGE)
    : [];
  const baseline = source.baseline !== null && typeof source.baseline === 'object'
      && Number.isFinite(Number(source.baseline.total))
    ? {
        total: Math.round(Number(source.baseline.total) * 100) / 100,
        kimi: Number.isFinite(Number(source.baseline.kimi)) ? Number(source.baseline.kimi) : null,
        dsh: Number.isFinite(Number(source.baseline.dsh)) ? Number(source.baseline.dsh) : null,
        at: Number.isFinite(Number(source.baseline.at)) ? Number(source.baseline.at) : 0,
      }
    : null;
  return {
    version: 1,
    config: normalizeConfig(source.config),
    usage,
    baseline,
    updatedAt: Number.isFinite(Number(source.updatedAt)) ? Number(source.updatedAt) : 0,
  };
}

let state = defaultState();

function loadState() {
  try {
    return normalizeState(JSON.parse(readFileSync(STATE_FILE, 'utf8')));
  } catch {
    return defaultState();
  }
}

function saveState() {
  state.updatedAt = Date.now();
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (error) {
    console.error('[kimi-bridge] could not save state:', error);
  }
}

function recordUsage(entry) {
  const normalized = normalizeUsageEntry(entry);
  if (!normalized) return;
  state.usage.push(normalized);
  if (state.usage.length > MAX_USAGE) state.usage = state.usage.slice(-MAX_USAGE);
  saveState();
}

/** Capture the starting combined wallet the first time both balances are readable. */
function rememberBaseline(kimi, dsh) {
  if (state.baseline !== null) return;
  if (!Number.isFinite(kimi) || !Number.isFinite(dsh)) return;
  state.baseline = { kimi, dsh, total: Math.round((kimi + dsh) * 100) / 100, at: Date.now() };
  saveState();
}

/* -------------------------------------------------------------------------- */
/* Credentials                                                                 */
/* -------------------------------------------------------------------------- */

async function resolveApiKey(ctx) {
  const fromEnv = String(process.env.MOONSHOT_API_KEY || '').trim();
  if (fromEnv !== '') return { key: fromEnv, source: 'env' };
  const credentials = ctx.get?.('credentials');
  if (!credentials) return null;
  try {
    const record = await credentials.readRecord(CREDENTIAL_KEY);
    if (record && record.kind === 'api-key' && typeof record.key === 'string' && record.key.trim() !== '') {
      return { key: record.key.trim(), source: 'stored' };
    }
  } catch (error) {
    console.error('[kimi-bridge] could not read credential:', error);
  }
  return null;
}

async function storeApiKey(ctx, key) {
  const credentials = ctx.get?.('credentials');
  if (!credentials) throw new Error('凭据服务不可用，无法保存 API Key');
  const value = String(key || '').trim();
  if (value === '') throw new Error('API Key 不能为空');
  await credentials.modifyRecord(CREDENTIAL_KEY, async () => ({ kind: 'api-key', key: value }));
}

async function clearApiKey(ctx) {
  const credentials = ctx.get?.('credentials');
  if (!credentials) throw new Error('凭据服务不可用');
  await credentials.deleteRecord(CREDENTIAL_KEY);
}

/* -------------------------------------------------------------------------- */
/* Network: CONNECT tunnel + request                                           */
/* -------------------------------------------------------------------------- */

function message(error) {
  if (!error) return 'unknown error';
  return String(error.message || error).slice(0, 400);
}

function normalizeHost(hostname) {
  return String(hostname || '').replace(/^\[|\]$/g, '');
}

/** Parse "127.0.0.1:7890", "http://user:pass@host:port", ... into a proxy descriptor. */
function parseProxyAddress(value) {
  const text = String(value || '').trim();
  if (text === '') return null;
  let candidate = text;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `http://${candidate}`;
  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = normalizeHost(url.hostname);
  const port = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  if (host === '' || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const auth = url.username !== ''
    ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}`
    : null;
  return { host, port, auth, label: `${url.protocol}//${host}:${port}` };
}

function envProxyUrl() {
  for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const value = String(process.env[key] || '').trim();
    if (value !== '') return value;
  }
  return '';
}

/** Read the Windows system proxy (Clash/v2rayN "system proxy" mode) with a short cache. */
let systemProxyCache = { at: 0, value: null };

function readSystemProxy() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, timeout: 2500 },
      (error, stdout) => {
        if (error || !stdout) {
          resolve(null);
          return;
        }
        const enabled = /ProxyEnable\s+REG_DWORD\s+0x1\b/.exec(stdout);
        const server = /ProxyServer\s+REG_SZ\s+(\S+)/.exec(stdout);
        if (!enabled || !server) {
          resolve(null);
          return;
        }
        let raw = server[1];
        // "http=127.0.0.1:7890;https=127.0.0.1:7890" or a bare "127.0.0.1:7890".
        if (raw.includes('=')) {
          const parts = raw.split(';').map((part) => part.trim()).filter(Boolean);
          const http = parts.find((part) => /^https?=/i.test(part));
          raw = http ? http.replace(/^https?=/i, '') : parts[0].replace(/^[a-z]+=/i, '');
        }
        resolve(parseProxyAddress(raw));
      },
    );
  });
}

async function systemProxy() {
  if (Date.now() - systemProxyCache.at < PROXY_TTL_MS) return systemProxyCache.value;
  const value = await readSystemProxy();
  systemProxyCache = { at: Date.now(), value };
  return value;
}

function connectViaProxy(proxy, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.host, port: proxy.port });
    let settled = false;
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => finish(new Error(`proxy ${proxy.label} timed out`)), timeoutMs);
    function finish(error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        socket.destroy();
        reject(error);
      } else {
        socket.removeListener('data', onData);
        resolve(socket);
      }
    }
    function onData(chunk) {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buffer.length > 16 * 1024) finish(new Error('proxy response header too large'));
        return;
      }
      const head = buffer.subarray(0, end).toString('latin1');
      const match = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(head);
      if (!match) return finish(new Error('malformed proxy response'));
      const status = Number(match[1]);
      if (status < 200 || status >= 300) return finish(new Error(`proxy refused CONNECT (${status})`));
      const rest = buffer.subarray(end + 4);
      if (rest.length > 0) socket.unshift(rest);
      finish(null);
    }
    socket.setNoDelay(true);
    socket.once('error', finish);
    socket.on('data', onData);
    socket.once('connect', () => {
      const authority = `${host}:${port}`;
      let head = `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n`;
      if (proxy.auth) head += `Proxy-Authorization: ${proxy.auth}\r\n`;
      socket.write(`${head}\r\n`);
    });
  });
}

function connectTls(socket, host, timeoutMs) {
  return new Promise((resolve, reject) => {
    const tlsSocket = tls.connect({ socket, servername: host });
    const timer = setTimeout(() => {
      tlsSocket.destroy();
      reject(new Error('TLS handshake timed out'));
    }, timeoutMs);
    tlsSocket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve(tlsSocket);
    });
    tlsSocket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** An https.Agent whose one connection is an already-established tunnel. */
class PinnedTunnelAgent extends https.Agent {
  constructor(socket) {
    super({ keepAlive: false, maxSockets: 1 });
    this.pinnedSocket = socket;
  }

  createConnection() {
    return this.pinnedSocket;
  }
}

function readBody(response, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    response.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        response.destroy(new Error(`response exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    response.once('end', () => resolve(Buffer.concat(chunks)));
    response.once('error', reject);
    response.once('aborted', () => reject(new Error('response aborted')));
  });
}

function decodeBody(buffer, encoding) {
  const value = String(encoding || '').toLowerCase().trim();
  if (value === '' || value === 'identity') return buffer;
  try {
    if (value.includes('gzip')) return zlib.gunzipSync(buffer);
    if (value.includes('br')) return zlib.brotliDecompressSync(buffer);
    if (value.includes('deflate')) return zlib.inflateSync(buffer);
  } catch {
    // Keep the raw bytes when the server lied about the encoding.
  }
  return buffer;
}

function decodeText(buffer, contentType) {
  let charset = '';
  const fromHeader = /charset=([\w-]+)/i.exec(String(contentType || ''));
  if (fromHeader) charset = fromHeader[1].toLowerCase();
  if (charset === '') {
    const head = buffer.subarray(0, 2048).toString('latin1');
    const meta = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head);
    if (meta) charset = meta[1].toLowerCase();
  }
  if (charset !== '' && charset !== 'utf-8' && charset !== 'utf8') {
    try {
      return new TextDecoder(charset).decode(buffer);
    } catch {
      // Fall through to UTF-8 when the runtime lacks that ICU table.
    }
  }
  return buffer.toString('utf8');
}

/**
 * One HTTP exchange, optionally through an HTTP proxy.
 * @returns {Promise<{status:number, headers:object, body:Buffer, url:string}>}
 */
async function requestOnce(options) {
  const url = options.url;
  const parsed = new URL(url);
  const isHttps = parsed.protocol === 'https:';
  const host = normalizeHost(parsed.hostname);
  const port = Number(parsed.port) || (isHttps ? 443 : 80);
  const path = `${parsed.pathname}${parsed.search}`;
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs || 30_000;
  const maxBytes = options.maxBytes || 4 * 1024 * 1024;
  const signal = options.signal || null;
  const proxy = options.proxy || null;
  const headers = { host: parsed.host, 'accept-encoding': 'identity', ...(options.headers || {}) };
  const bodyBuffer = options.body === null || options.body === undefined
    ? null
    : Buffer.isBuffer(options.body) ? options.body : Buffer.from(String(options.body), 'utf8');
  if (bodyBuffer) headers['content-length'] = String(bodyBuffer.length);

  let request;
  let tunnel = null;
  try {
    if (proxy && isHttps) {
      const raw = await connectViaProxy(proxy, host, port, timeoutMs);
      tunnel = await connectTls(raw, host, timeoutMs);
      request = https.request({
        host,
        port,
        path,
        method,
        headers,
        agent: new PinnedTunnelAgent(tunnel),
      });
    } else if (proxy && !isHttps) {
      request = http.request({
        host: proxy.host,
        port: proxy.port,
        path: url,
        method,
        headers: {
          ...headers,
          host: parsed.host,
          ...(proxy.auth ? { 'proxy-authorization': proxy.auth } : {}),
        },
      });
    } else {
      request = (isHttps ? https : http).request({ host, port, path, method, headers });
    }
  } catch (error) {
    if (tunnel && !tunnel.destroyed) tunnel.destroy();
    throw error;
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => request.destroy(new Error(`request timed out after ${timeoutMs}ms`)), timeoutMs);
    const onAbort = () => request.destroy(new Error('request aborted'));
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (tunnel && !tunnel.destroyed) tunnel.destroy();
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        request.destroy();
        reject(new Error('request aborted'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    request.on('response', (response) => {
      readBody(response, maxBytes)
        .then((buffer) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({
            status: response.statusCode || 0,
            headers: response.headers,
            body: decodeBody(buffer, response.headers['content-encoding']),
            url,
          });
        })
        .catch((error) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(error);
        });
    });
    request.on('error', (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });
    if (bodyBuffer) request.write(bodyBuffer);
    request.end();
  });
}

/** Follow up to `maxRedirects` same-request redirects. */
async function requestFollow(options, maxRedirects = 5) {
  let current = { ...options };
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const response = await requestOnce(current);
    const location = response.headers.location;
    if (response.status >= 300 && response.status < 400 && typeof location === 'string' && hop < maxRedirects) {
      let nextUrl;
      try {
        nextUrl = new URL(location, current.url).href;
      } catch {
        return response;
      }
      const nextMethod = current.method === 'POST' ? 'GET' : current.method;
      const nextHeaders = { ...(current.headers || {}) };
      if (nextMethod === 'GET' && current.method === 'POST') {
        delete nextHeaders['content-type'];
        delete nextHeaders['content-length'];
      }
      current = { ...current, url: nextUrl, method: nextMethod, headers: nextHeaders, body: nextMethod === 'POST' ? current.body : null };
      continue;
    }
    return response;
  }
  throw new Error('too many redirects');
}

async function requestText(options) {
  const response = await requestFollow(options);
  return {
    status: response.status,
    headers: response.headers,
    text: decodeText(response.body, response.headers['content-type']),
    url: response.url,
  };
}

/* -------------------------------------------------------------------------- */
/* Proxy discovery                                                             */
/* -------------------------------------------------------------------------- */

let proxyCache = { at: 0, value: null };

function tcpReachable(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(false);
      }
    }, timeoutMs);
    socket.once('connect', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function findLocalProxy(signal) {
  if (proxyCache.value !== null && Date.now() - proxyCache.at < PROXY_TTL_MS) return proxyCache.value;
  const fromSystem = await systemProxy();
  if (fromSystem && await tcpReachable(fromSystem.host, fromSystem.port, 800)) {
    proxyCache = { at: Date.now(), value: fromSystem };
    return fromSystem;
  }
  const candidates = COMMON_PROXY_PORTS.map((port) => ({ host: '127.0.0.1', port }));
  const checks = await Promise.all(candidates.map(async (candidate) => {
    if (signal && signal.aborted) return null;
    const reachable = await tcpReachable(candidate.host, candidate.port, 800);
    return reachable ? candidate : null;
  }));
  const found = checks.find(Boolean);
  proxyCache = { at: Date.now(), value: found ? parseProxyAddress(`http://${found.host}:${found.port}`) : null };
  return proxyCache.value;
}

async function resolveProxyForFetch(proxyMode, config, signal) {
  if (proxyMode === 'off') return null;
  if (typeof proxyMode === 'string' && proxyMode !== '' && proxyMode !== 'auto') return parseProxyAddress(proxyMode);
  if (config.proxy !== '') return parseProxyAddress(config.proxy);
  const env = envProxyUrl();
  if (env !== '') return parseProxyAddress(env);
  return await findLocalProxy(signal);
}

/** Exit IP through an optional proxy; tries a few endpoints to stay useful. */
async function fetchExitIp(proxy, signal) {
  const endpoints = [
    { url: 'https://myip.ipip.net', parse: (text) => {
      const match = /(\d{1,3}(?:\.\d{1,3}){3})/.exec(text);
      return match ? { ip: match[1], country: '', city: '' } : null;
    } },
    { url: 'http://ip-api.com/json/?fields=status,country,city,query', parse: (text) => {
      const data = JSON.parse(text);
      if (data && data.status === 'success' && typeof data.query === 'string') {
        return { ip: data.query, country: data.country || '', city: data.city || '' };
      }
      return null;
    } },
    { url: 'https://api.ipify.org?format=json', parse: (text) => {
      const data = JSON.parse(text);
      return data && typeof data.ip === 'string' ? { ip: data.ip, country: '', city: '' } : null;
    } },
    { url: 'https://icanhazip.com', parse: (text) => {
      const ip = text.trim();
      return /^[\da-f.:]+$/i.test(ip) && ip.length <= 64 ? { ip, country: '', city: '' } : null;
    } },
  ];
  for (const endpoint of endpoints) {
    try {
      const response = await requestText({
        url: endpoint.url,
        proxy,
        timeoutMs: 6000,
        signal,
        maxBytes: 4096,
        headers: { accept: 'application/json,text/plain' },
      });
      if (response.status === 200) {
        const parsed = endpoint.parse(response.text);
        if (parsed) return parsed;
      }
    } catch {
      // Try the next endpoint.
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* HTML → text / markdown                                                      */
/* -------------------------------------------------------------------------- */

const ENTITY_MAP = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', middot: '·', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
  times: '×', divide: '÷', deg: '°', plusmn: '±', frac12: '½', frac14: '¼',
};

function decodeEntities(text) {
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCharCode(parseInt(dec, 10)))
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name) => ENTITY_MAP[name.toLowerCase()] ?? match);
}

function safeCharCode(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function collapseWhitespace(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractTitle(html) {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? collapseWhitespace(decodeEntities(match[1])).slice(0, 160) : '';
}

/** Convert a page to readable text, or a loose markdown subset. */
function htmlToText(html, format) {
  let source = String(html);
  source = source.replace(/<!--[\s\S]*?-->/g, ' ');
  source = source.replace(/<(script|style|noscript|template|svg|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ');
  // An unclosed style/script tag must not swallow the rest of the page.
  source = source.replace(/<(script|style|noscript|template|svg|iframe)\b[^>]*>[\s\S]*$/gi, ' ');
  source = source.replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ');

  if (format === 'markdown') {
    source = source.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
      const text = collapseWhitespace(decodeEntities(label));
      if (text === '') return '';
      if (href.startsWith('http') || href.startsWith('/') || href.startsWith('#')) {
        return text === href ? href : `[${text}](${href})`;
      }
      return text;
    });
    source = source.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
      const text = collapseWhitespace(decodeEntities(inner));
      return text ? `\n\n${'#'.repeat(Number(level))} ${text}\n\n` : ' ';
    });
    source = source.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => `**${collapseWhitespace(decodeEntities(inner))}**`);
    source = source.replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => `*${collapseWhitespace(decodeEntities(inner))}*`);
    source = source.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => `\`${collapseWhitespace(decodeEntities(inner))}\``);
    source = source.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${collapseWhitespace(decodeEntities(inner))}`);
  }

  source = source.replace(/<br\s*\/?>/gi, '\n');
  source = source.replace(/<\/(p|div|section|article|header|footer|main|aside|nav|ul|ol|dl|table|tr|h[1-6]|blockquote|pre|figure|figcaption|form|fieldset|details|summary)>/gi, '\n');
  source = source.replace(/<(hr)\s*\/?>/gi, '\n---\n');
  source = source.replace(/<\/(td|th)>/gi, '\t');
  source = source.replace(/<[^>]+>/g, ' ');
  source = decodeEntities(source);
  source = collapseWhitespace(source);
  return source;
}

/* -------------------------------------------------------------------------- */
/* Moonshot API                                                                */
/* -------------------------------------------------------------------------- */

function joinApiUrl(baseUrl, suffix) {
  return `${String(baseUrl).replace(/\/+$/, '')}/${String(suffix).replace(/^\/+/, '')}`;
}

function extractApiError(data, fallbackText) {
  if (data && typeof data === 'object') {
    if (data.error && typeof data.error.message === 'string') return data.error.message;
    if (typeof data.message === 'string') return data.message;
    if (typeof data.detail === 'string') return data.detail;
  }
  const text = String(fallbackText || '').trim();
  return text === '' ? 'no error detail' : text.slice(0, 300);
}

/**
 * Send one chat completion request.
 * Direct first, then the configured/detected proxy when the direct path fails.
 */
async function callKimiChat(options) {
  const config = options.config;
  const apiKey = options.apiKey;
  const model = options.model;
  const temperature = options.temperature;
  const url = joinApiUrl(config.baseUrl, 'chat/completions');
  const payload = {
    model,
    messages: options.messages,
    stream: false,
  };
  if (Number.isFinite(temperature)) payload.temperature = temperature;
  if (Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    payload.max_tokens = Math.max(1, Math.min(131072, Math.round(options.maxTokens)));
  }
  if (options.json === true) payload.response_format = { type: 'json_object' };
  const body = JSON.stringify(payload);
  const headers = {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    accept: 'application/json',
  };
  const mode = options.proxyMode || 'auto';
  const explicit = mode !== 'auto' && mode !== 'off' ? parseProxyAddress(mode) : null;
  const started = Date.now();
  const send = async (bodyText) => {
    if (mode === 'off' || explicit) {
      return await requestText({
        url,
        method: 'POST',
        headers,
        body: bodyText,
        proxy: explicit,
        timeoutMs: 180_000,
        maxBytes: 8 * 1024 * 1024,
      });
    }
    try {
      return await requestText({
        url,
        method: 'POST',
        headers,
        body: bodyText,
        proxy: null,
        timeoutMs: 180_000,
        maxBytes: 8 * 1024 * 1024,
      });
    } catch (directError) {
      const configured = config.proxy !== '' ? parseProxyAddress(config.proxy) : null;
      const fallback = configured || (await findLocalProxy());
      if (!fallback) throw directError;
      return await requestText({
        url,
        method: 'POST',
        headers,
        body: bodyText,
        proxy: fallback,
        timeoutMs: 180_000,
        maxBytes: 8 * 1024 * 1024,
      });
    }
  };
  let response = await send(body);
  // Reasoning-first models reject any temperature but 1; drop it and retry once.
  if (response.status === 400 && /temperature/i.test(response.text) && Object.prototype.hasOwnProperty.call(payload, 'temperature')) {
    delete payload.temperature;
    response = await send(JSON.stringify(payload));
  }
  let data = null;
  try {
    data = JSON.parse(response.text);
  } catch {
    // Leave data null; the error path below reports the body.
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Kimi API HTTP ${response.status}：${extractApiError(data, response.text)}`);
  }
  const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
  const content = choice && choice.message && typeof choice.message.content === 'string'
    ? choice.message.content
    : '';
  if (content === '') {
    if (choice && choice.finish_reason === 'length') {
      throw new Error('Kimi 的思考占满了本次 max_tokens，没有留下最终回答；请把 max_tokens 调大，或不传该参数让接口用默认值。');
    }
    const reasoning = choice && choice.message && typeof choice.message.reasoning_content === 'string'
      ? choice.message.reasoning_content
      : '';
    if (reasoning !== '') {
      // A reasoning-only answer still carries its whole result in `reasoning_content`.
      return {
        content: reasoning,
        usage: normalizeUsage(data.usage),
        model: (data && data.model) || model,
        finishReason: choice.finish_reason || '',
        elapsedMs: Date.now() - started,
      };
    }
    throw new Error('Kimi API 返回了空回答');
  }
  return {
    content,
    usage: normalizeUsage(data.usage),
    model: (data && data.model) || model,
    finishReason: choice ? choice.finish_reason || '' : '',
    elapsedMs: Date.now() - started,
  };
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  const promptTokens = Number(usage.prompt_tokens) || 0;
  const completionTokens = Number(usage.completion_tokens) || 0;
  return {
    promptTokens,
    completionTokens,
    totalTokens: Number(usage.total_tokens) || promptTokens + completionTokens,
  };
}

async function fetchKimiBalance(apiKey, config, signal) {
  const url = joinApiUrl(config.baseUrl, 'users/me/balance');
  const response = await requestText({
    url,
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    timeoutMs: 20_000,
    signal,
    maxBytes: 64 * 1024,
  });
  let data = null;
  try {
    data = JSON.parse(response.text);
  } catch {
    // Reported below.
  }
  if (response.status < 200 || response.status >= 300 || !data) {
    throw new Error(`余额接口 HTTP ${response.status}${data ? `：${extractApiError(data, '')}` : ''}`);
  }
  const payload = data.data && typeof data.data === 'object' ? data.data : data;
  const toNumber = (value) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
  };
  const available = toNumber(payload.available_balance);
  const cash = toNumber(payload.cash_balance);
  const voucher = toNumber(payload.voucher_balance);
  return {
    available,
    cash,
    voucher,
    currency: 'CNY',
    at: Date.now(),
  };
}

async function fetchKimiModels(apiKey, config, signal) {
  const url = joinApiUrl(config.baseUrl, 'models');
  const response = await requestText({
    url,
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    timeoutMs: 20_000,
    signal,
    maxBytes: 512 * 1024,
  });
  if (response.status < 200 || response.status >= 300) throw new Error(`模型列表 HTTP ${response.status}`);
  let data = null;
  try {
    data = JSON.parse(response.text);
  } catch {
    throw new Error('模型列表不是合法 JSON');
  }
  const rows = Array.isArray(data?.data) ? data.data : [];
  const ids = rows.map((row) => (row && typeof row.id === 'string' ? row.id : '')).filter(Boolean);
  if (ids.length === 0) throw new Error('模型列表为空');
  return ids.sort();
}

/* -------------------------------------------------------------------------- */
/* Balances (Kimi wallet + DSH wallet)                                         */
/* -------------------------------------------------------------------------- */

let kimBalanceCache = { at: 0, value: null };

async function readKimiWallet(ctx, force = false) {
  const keyInfo = await resolveApiKey(ctx);
  if (!keyInfo) return { configured: false, keySource: null, balance: null, error: null };
  if (!force && kimBalanceCache.value !== null && Date.now() - kimBalanceCache.at < BALANCE_TTL_MS) {
    return kimBalanceCache.value;
  }
  try {
    const balance = await fetchKimiBalance(keyInfo.key, state.config);
    const value = { configured: true, keySource: keyInfo.source, balance, error: null };
    kimBalanceCache = { at: Date.now(), value };
    return value;
  } catch (error) {
    const value = { configured: true, keySource: keyInfo.source, balance: null, error: message(error) };
    kimBalanceCache = { at: Date.now(), value };
    return value;
  }
}

async function readDshWallet(ctx) {
  const account = ctx.get?.('deepseekAccount');
  if (!account) return { available: false, wallets: [], cny: null, error: '账户服务不可用' };
  try {
    const detail = await account.getBalance({
      version: '0.1.0',
      locale: 'zh-CN',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    });
    if (!detail || detail.status !== 'ready') return { available: false, wallets: [], cny: null, error: '未登录或余额不可用' };
    const wallets = [
      ...(detail.value || []).map((wallet) => ({ currency: wallet.currency, balance: wallet.balance, kind: 'balance' })),
      ...(detail.bonusWallets || []).map((wallet) => ({ currency: wallet.currency, balance: wallet.balance, kind: 'bonus' })),
    ];
    const cny = wallets
      .filter((wallet) => wallet.currency === 'CNY')
      .reduce((sum, wallet) => sum + (Number(wallet.balance) || 0), 0);
    return { available: true, wallets, cny: Math.round(cny * 100) / 100, error: null };
  } catch (error) {
    return { available: false, wallets: [], cny: null, error: message(error) };
  }
}

/* -------------------------------------------------------------------------- */
/* Tools                                                                       */
/* -------------------------------------------------------------------------- */

function toolFail(error) {
  return { ok: false, error: String(error && error.message ? error.message : error) };
}

/** Ask Kimi one question. */
async function runKimiChat(args, ctx, exec) {
  const keyInfo = await resolveApiKey(ctx);
  if (!keyInfo) {
    return {
      ok: false,
      error: '还没有 Kimi API Key：在 设置 → Kimi 桥 里填入，或设置环境变量 MOONSHOT_API_KEY 后重开 DSH。',
    };
  }
  const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : '';
  if (prompt === '') return { ok: false, error: 'prompt 不能为空' };
  const config = state.config;
  const model = cleanText(args?.model, 120) || config.model;
  const messages = [];
  if (typeof args?.system === 'string' && args.system.trim() !== '') {
    messages.push({ role: 'system', content: args.system.trim() });
  }
  messages.push({ role: 'user', content: prompt });
  const started = Date.now();
  try {
    const result = await callKimiChat({
      apiKey: keyInfo.key,
      config,
      model,
      messages,
      temperature: Number.isFinite(Number(args?.temperature))
        ? clampNumber(args.temperature, 0, 2, undefined)
        : (config.temperature !== DEFAULT_CONFIG.temperature ? config.temperature : undefined),
      maxTokens: clampNumber(args?.max_tokens, 1, 131072, NaN),
      json: args?.json === true,
      proxyMode: typeof args?.proxy === 'string' && args.proxy.trim() !== '' ? args.proxy.trim() : 'auto',
      signal: exec?.signal,
    });
    recordUsage({
      at: Date.now(),
      model: result.model,
      usage: result.usage,
      ms: Date.now() - started,
      ok: true,
    });
    let wallet = null;
    if (args?.check_balance !== false) {
      wallet = await readKimiWallet(ctx, false).catch(() => null);
    }
    return {
      ok: true,
      answer: result.content,
      model: result.model,
      finishReason: result.finishReason,
      usage: result.usage,
      balance: wallet && wallet.balance ? wallet.balance : null,
      balanceError: wallet ? wallet.error : null,
      elapsedMs: Date.now() - started,
    };
  } catch (error) {
    recordUsage({
      at: Date.now(),
      model,
      usage: null,
      ms: Date.now() - started,
      ok: false,
      error: message(error),
    });
    return { ok: false, error: message(error), elapsedMs: Date.now() - started };
  }
}

async function runKimiBalance(ctx) {
  const keyInfo = await resolveApiKey(ctx);
  if (!keyInfo) {
    return { ok: false, error: '还没有 Kimi API Key：在 设置 → Kimi 桥 里填入，或设置环境变量 MOONSHOT_API_KEY。' };
  }
  try {
    const balance = await fetchKimiBalance(keyInfo.key, state.config);
    kimBalanceCache = { at: Date.now(), value: { configured: true, keySource: keyInfo.source, balance, error: null } };
    const dsh = await readDshWallet(ctx);
    const total = balance.available !== null && dsh.cny !== null
      ? Math.round((balance.available + dsh.cny) * 100) / 100
      : null;
    return { ok: true, kimi: balance, dsh, total, budget: state.config.budget };
  } catch (error) {
    return { ok: false, error: message(error) };
  }
}

/** Fetch a page through the local proxy (the VPN channel). */
async function runVpnFetch(args, ctx, exec) {
  const rawUrl = typeof args?.url === 'string' ? args.url.trim() : '';
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: 'url 不是有效地址' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: '只支持 http/https' };
  }
  const signal = exec?.signal;
  const proxyMode = typeof args?.proxy === 'string' && args.proxy.trim() !== '' ? args.proxy.trim() : 'auto';
  const maxChars = Math.round(clampNumber(args?.maxChars, 1000, MAX_FETCH_CHARS, 12000));
  const format = args?.format === 'markdown' ? 'markdown' : 'text';
  const started = Date.now();
  let proxy = null;
  try {
    proxy = await resolveProxyForFetch(proxyMode, state.config, signal);
  } catch {
    proxy = null;
  }
  try {
    const response = await requestText({
      url: rawUrl,
      proxy,
      signal,
      timeoutMs: 45_000,
      maxBytes: MAX_HTML_BYTES,
      headers: {
        'user-agent': USER_AGENT,
        accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5',
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
    const elapsedMs = Date.now() - started;
    if (response.status >= 400) {
      return {
        ok: false,
        status: response.status,
        url: rawUrl,
        finalUrl: response.url,
        proxy: proxy ? proxy.label : 'direct',
        elapsedMs,
        error: `HTTP ${response.status}`,
      };
    }
    const contentType = String(response.headers['content-type'] || '');
    let text;
    let title = '';
    if (/json/i.test(contentType)) {
      try {
        text = JSON.stringify(JSON.parse(response.text), null, 2);
      } catch {
        text = response.text;
      }
    } else if (/html/i.test(contentType) || /<html[\s>]/i.test(response.text.slice(0, 500))) {
      title = extractTitle(response.text);
      text = htmlToText(response.text, format);
    } else {
      text = response.text;
    }
    const truncated = text.length > maxChars;
    if (truncated) text = text.slice(0, maxChars);
    return {
      ok: true,
      status: response.status,
      url: rawUrl,
      finalUrl: response.url,
      title,
      contentType,
      proxy: proxy ? proxy.label : 'direct',
      truncated,
      chars: text.length,
      elapsedMs,
      text,
    };
  } catch (error) {
    return {
      ok: false,
      url: rawUrl,
      proxy: proxy ? proxy.label : 'direct',
      elapsedMs: Date.now() - started,
      error: message(error),
    };
  }
}

/** Probe candidate proxies and show their exit IPs, so "VPN works" is a measurement. */
async function runVpnProbe(args, exec) {
  const signal = exec?.signal;
  const candidates = [];
  const seen = new Set();
  const add = (value) => {
    const text = String(value || '').trim();
    if (text === '' || seen.has(text)) return;
    seen.add(text);
    candidates.push(text);
  };
  const env = envProxyUrl();
  if (env !== '') add(env);
  const system = await systemProxy();
  if (system) add(system.label);
  if (state.config.proxy !== '') add(state.config.proxy);
  if (typeof args?.proxy === 'string' && args.proxy.trim() !== '') add(args.proxy.trim());
  for (const port of COMMON_PROXY_PORTS) add(`http://127.0.0.1:${port}`);

  const results = [];
  for (const value of candidates) {
    if (signal && signal.aborted) break;
    const proxy = parseProxyAddress(value);
    if (!proxy) {
      results.push({ url: value, ok: false, error: '地址无效，只支持 http://host:port', ms: 0 });
      continue;
    }
    const reachable = await tcpReachable(proxy.host, proxy.port, 700);
    if (!reachable) {
      results.push({ url: proxy.label, ok: false, error: '端口未监听', ms: 0 });
      continue;
    }
    const started = Date.now();
    try {
      const exit = await fetchExitIp(proxy, signal);
      if (!exit) throw new Error('出口地址检测失败');
      results.push({
        url: proxy.label,
        ok: true,
        ms: Date.now() - started,
        exitIp: exit.ip,
        country: exit.country,
        city: exit.city,
      });
    } catch (error) {
      results.push({ url: proxy.label, ok: false, ms: Date.now() - started, error: message(error) });
    }
    if (results.filter((row) => row.ok).length >= 2) break;
  }

  let direct = null;
  try {
    const started = Date.now();
    const exit = await fetchExitIp(null, signal);
    direct = exit ? { ok: true, ms: Date.now() - started, exitIp: exit.ip, country: exit.country, city: exit.city } : null;
  } catch {
    direct = null;
  }
  const working = results.filter((row) => row.ok);
  return {
    ok: true,
    candidates: results,
    recommended: working.length > 0 ? working[0].url : null,
    direct,
    changed: Boolean(direct && working.length > 0 && direct.exitIp !== working[0].exitIp),
  };
}

function walletLine(wallet) {
  if (!wallet || typeof wallet !== 'object' || !('available' in wallet)) return null;
  const available = wallet.available === null || wallet.available === undefined ? '—' : wallet.available;
  const cash = wallet.cash === null || wallet.cash === undefined ? '—' : wallet.cash;
  const voucher = wallet.voucher === null || wallet.voucher === undefined ? '—' : wallet.voucher;
  return `Kimi 余额：¥${available}（现金 ¥${cash}，代金券 ¥${voucher}）`;
}

/** Shared output projection for the four tools; each tool returns its own field subset. */
function toolOutput() {
  return {
    schema: {
      type: 'object',
      // Only `ok` is pinned; every other field may be null or absent depending on the
      // channel, and the renderer below decides what to show.
      properties: {
        ok: { type: 'boolean' },
        error: {},
        answer: {},
        text: {},
        model: {},
        usage: {},
        balance: {},
        kimi: {},
        dsh: {},
        total: {},
        budget: {},
        candidates: {},
        recommended: {},
        direct: {},
        changed: {},
        proxy: {},
        status: {},
        title: {},
        truncated: {},
        chars: {},
        elapsedMs: {},
        balanceError: {},
      },
      required: ['ok'],
    },
    render(args, value) {
      if (value && value.ok === false) {
        return [{ type: 'text', text: `Kimi 桥失败：${value.error || '未知错误'}` }];
      }
      const lines = [];
      if (typeof value?.answer === 'string') lines.push(value.answer);
      else if (typeof value?.text === 'string') lines.push(value.text);
      if (value?.usage && (value.usage.totalTokens || value.usage.promptTokens)) {
        lines.push(`— ${value.model || ''} ｜ ${value.usage.promptTokens} in / ${value.usage.completionTokens} out tokens ｜ ${value.elapsedMs || 0} ms`);
      }
      const balanceLine = walletLine(value?.balance) || walletLine(value?.kimi);
      if (balanceLine !== null) lines.push(balanceLine);
      if (value?.dsh && value.dsh.available) {
        lines.push(`DSH 余额：¥${value.dsh.cny} ｜ 合计 ¥${value.total} / 预算 ¥${value.budget}`);
      }
      if (value?.proxy) lines.push(`通道：${value.proxy}${value.status ? ` ｜ HTTP ${value.status}` : ''}`);
      if (typeof value?.title === 'string' && value.title !== '') lines.push(`标题：${value.title}`);
      if (Array.isArray(value?.candidates)) {
        for (const row of value.candidates) {
          lines.push(row.ok
            ? `✓ ${row.url} → ${row.exitIp}${row.country ? `（${row.country}${row.city ? ` ${row.city}` : ''}）` : ''} ${row.ms}ms`
            : `✗ ${row.url} — ${row.error || '不可用'}`);
        }
        if (value.direct) lines.push(`直连出口：${value.direct.exitIp || '未知'}`);
        lines.push(value.recommended ? `推荐代理：${value.recommended}${value.changed ? '（出口已变化，代理生效）' : ''}` : '没有找到可用代理。');
      }
      if (value?.balanceError) lines.push(`余额查询失败：${value.balanceError}`);
      return [{ type: 'text', text: lines.join('\n') || '（空结果）' }];
    },
  };
}

function makeTools(ctx) {
  return [
    {
      name: 'kimi_chat',
      description:
        '向 Kimi（Moonshot API）提一个问题并拿到回答：换一个模型看同一件事、写长文、审稿、翻译、做结构化 JSON 输出。'
        + '支持 system 人设、model 选择、temperature、max_tokens、json 输出。'
        + '请求默认直连，直连失败会自动尝试本机代理（Clash / v2rayN 的 mixed 端口）。'
        + '回答附带 token 用量和 Kimi 余额；不用它做能直接办到的小事，省着点花。',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', description: '要问 Kimi 的内容。' },
          system: { type: 'string', description: '可选：给 Kimi 的角色设定或输出要求。' },
          model: { type: 'string', description: `可选：模型名，默认用设置里的「${state.config.model}」。` },
          temperature: { type: 'number', description: '可选：0–2，默认跟随设置。' },
          max_tokens: { type: 'number', description: '可选：回答的 token 上限。' },
          json: { type: 'boolean', description: '可选：true 时要求返回 JSON 对象。' },
          proxy: { type: 'string', description: "可选：'auto'（默认，直连失败走代理）、'off'（只直连）或 http://127.0.0.1:7890 这样的具体代理。" },
          check_balance: { type: 'boolean', description: '可选：是否顺带查一次 Kimi 余额（默认 true，有 60 秒缓存）。' },
        },
        required: ['prompt'],
      },
      output: toolOutput(),
      async execute(args, exec) {
        try {
          return await runKimiChat(args, ctx, exec);
        } catch (error) {
          return toolFail(error);
        }
      },
    },
    {
      name: 'kimi_balance',
      description: '查询 Kimi（Moonshot）账户余额，以及 DSH 账户余额，并给出两者合计和预算。用于盯着「6.7 元」这种跨模型总账。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: toolOutput(),
      async execute() {
        try {
          return await runKimiBalance(ctx);
        } catch (error) {
          return toolFail(error);
        }
      },
    },
    {
      name: 'vpn_fetch',
      description:
        '通过本机 VPN/代理（Clash、v2rayN、mihomo 的 HTTP mixed 端口）抓取一个网页并返回正文，'
        + 'HTML 会转成可读文本或 Markdown（保留标题、链接、列表）。默认自动探测 127.0.0.1 的常见代理端口；'
        + '没有代理时退回直连。用于访问需要翻墙的站点，或任何需要干净正文的网页。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要抓取的 http/https 地址。' },
          format: { type: 'string', enum: ['text', 'markdown'], description: "可选：'text'（默认）或 'markdown'。" },
          maxChars: { type: 'number', description: '可选：返回正文的最大字符数，默认 12000，上限 60000。' },
          proxy: { type: 'string', description: "可选：'auto'（默认）、'off' 或具体代理地址 http://127.0.0.1:7890。" },
        },
        required: ['url'],
      },
      output: toolOutput(),
      async execute(args, exec) {
        try {
          return await runVpnFetch(args, ctx, exec);
        } catch (error) {
          return toolFail(error);
        }
      },
    },
    {
      name: 'vpn_probe',
      description:
        '探测本机可用的 VPN/代理：扫描常见代理端口与环境变量，逐个测出口 IP、国家城市和延迟，并给出直连出口作为对比，'
        + '用来确认「代理是否真的生效」。返回推荐代理地址与是否为出口切换。',
      parameters: {
        type: 'object',
        properties: {
          proxy: { type: 'string', description: '可选：额外探测一个具体代理地址，例如 http://127.0.0.1:7890。' },
        },
        additionalProperties: false,
      },
      output: toolOutput(),
      async execute(args, exec) {
        try {
          return await runVpnProbe(args || {}, exec);
        } catch (error) {
          return toolFail(error);
        }
      },
    },
  ];
}

/* -------------------------------------------------------------------------- */
/* Settings page HTTP API                                                      */
/* -------------------------------------------------------------------------- */

function sendJson(response, statusCode, value) {
  const body = JSON.stringify(value);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(body);
}

async function readJsonBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 64 * 1024) return null;
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Only this user's own page may read or change the settings.
 * The page is served either by the local web server (http on loopback) or by
 * the desktop shell through its own `dsh-app:` scheme.
 */
function isTrustedRequest(request) {
  const remote = request.socket?.remoteAddress ?? '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (!loopback) return false;
  const host = request.headers.host;
  if (typeof host !== 'string' || host === '') return false;
  const hostname = host.replace(/:\d+$/, '');
  const hostIsLoopback = hostname === '127.0.0.1'
    || hostname === 'localhost'
    || hostname === '[::1]'
    || hostname === '::1';
  if (!hostIsLoopback) return false;

  const origin = request.headers.origin;
  if (origin !== undefined) {
    if (origin === 'null') return false;
    let url;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      if (url.host !== host) return false;
    } else if (url.protocol !== 'dsh-app:') {
      return false;
    }
  }
  const isHttpOrigin = origin === undefined
    || origin.startsWith('http://')
    || origin.startsWith('https://');
  if (isHttpOrigin) {
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  }
  return true;
}

function summarizeUsage() {
  const usage = state.usage;
  const todayKey = new Date().toLocaleDateString('sv');
  const today = usage.filter((entry) => new Date(entry.at).toLocaleDateString('sv') === todayKey);
  const tokens = usage.reduce((sum, entry) => sum + entry.totalTokens, 0);
  return {
    total: usage.length,
    today: today.length,
    tokens,
    failed: usage.filter((entry) => entry.ok === false).length,
    last: usage.length > 0 ? usage[usage.length - 1] : null,
    entries: usage.slice(-20).reverse(),
  };
}

async function overviewPayload(ctx, options = {}) {
  const [wallet, dsh] = await Promise.all([
    readKimiWallet(ctx, options.forceBalance === true).catch((error) => ({
      configured: false, keySource: null, balance: null, error: message(error),
    })),
    readDshWallet(ctx),
  ]);
  const kimiAvailable = wallet.balance ? wallet.balance.available : null;
  if (kimiAvailable !== null && dsh.cny !== null) rememberBaseline(kimiAvailable, dsh.cny);
  const combined = kimiAvailable !== null && dsh.cny !== null
    ? Math.round((kimiAvailable + dsh.cny) * 100) / 100
    : null;
  const system = await systemProxy();
  return {
    ok: true,
    config: state.config,
    models: modelChoices(),
    key: { configured: wallet.configured, source: wallet.keySource },
    kimi: { balance: wallet.balance, error: wallet.error },
    dsh,
    combined,
    baseline: state.baseline,
    budget: state.config.budget,
    proxy: {
      configured: state.config.proxy,
      env: envProxyUrl(),
      system: system ? system.label : '',
      detected: proxyCache.value ? proxyCache.value.label : null,
    },
    usage: summarizeUsage(),
    stateFile: STATE_FILE,
  };
}

let modelCache = { at: 0, value: null };

function modelChoices() {
  const live = modelCache.value;
  const list = live && live.length > 0 ? live : PRESET_MODELS;
  const merged = [...new Set([state.config.model, ...list])];
  return merged;
}

async function refreshModelChoices(ctx, signal) {
  const keyInfo = await resolveApiKey(ctx);
  if (!keyInfo) return PRESET_MODELS;
  if (modelCache.value !== null && Date.now() - modelCache.at < MODELS_TTL_MS) return modelChoices();
  try {
    const ids = await fetchKimiModels(keyInfo.key, state.config, signal);
    modelCache = { at: Date.now(), value: ids };
  } catch {
    modelCache = { at: Date.now(), value: null };
  }
  return modelChoices();
}

async function handleOverview(request, response, ctx) {
  if (request.method !== 'GET') return sendJson(response, 405, { ok: false, error: 'method not allowed' });
  await refreshModelChoices(ctx).catch(() => undefined);
  const payload = await overviewPayload(ctx);
  return sendJson(response, 200, payload);
}

async function handleConfig(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'method not allowed' });
  const body = await readJsonBody(request);
  if (!body) return sendJson(response, 400, { ok: false, error: 'invalid body' });
  const candidate = body.config && typeof body.config === 'object' ? body.config : body;
  state.config = normalizeConfig({ ...state.config, ...candidate });
  saveState();
  return sendJson(response, 200, { ok: true, config: state.config });
}

async function handleKey(request, response, ctx) {
  if (request.method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) return sendJson(response, 400, { ok: false, error: 'invalid body' });
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    try {
      await storeApiKey(ctx, apiKey);
      kimBalanceCache = { at: 0, value: null };
      return sendJson(response, 200, { ok: true, key: { configured: true, source: 'stored' } });
    } catch (error) {
      return sendJson(response, 500, { ok: false, error: message(error) });
    }
  }
  if (request.method === 'DELETE') {
    try {
      await clearApiKey(ctx);
      kimBalanceCache = { at: 0, value: null };
      return sendJson(response, 200, { ok: true, key: { configured: Boolean(process.env.MOONSHOT_API_KEY), source: process.env.MOONSHOT_API_KEY ? 'env' : null } });
    } catch (error) {
      return sendJson(response, 500, { ok: false, error: message(error) });
    }
  }
  return sendJson(response, 405, { ok: false, error: 'method not allowed' });
}

async function handleTest(request, response, ctx) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'method not allowed' });
  const body = await readJsonBody(request);
  if (!body) return sendJson(response, 400, { ok: false, error: 'invalid body' });
  const kind = typeof body.kind === 'string' ? body.kind : 'kimi';
  if (kind === 'proxy') {
    const result = await runVpnProbe({ proxy: typeof body.proxy === 'string' ? body.proxy : '' }, {});
    return sendJson(response, 200, { ok: true, kind, result });
  }
  if (kind === 'models') {
    const models = await refreshModelChoices(ctx);
    return sendJson(response, 200, { ok: true, kind, models });
  }
  const keyInfo = await resolveApiKey(ctx);
  if (!keyInfo) return sendJson(response, 200, { ok: false, kind, error: '还没有 Kimi API Key' });
  const started = Date.now();
  try {
    const result = await callKimiChat({
      apiKey: keyInfo.key,
      config: state.config,
      model: state.config.model,
      messages: [{ role: 'user', content: '只回复两个字：在的' }],
      json: false,
      proxyMode: 'auto',
    });
    const wallet = await readKimiWallet(ctx, true).catch(() => null);
    return sendJson(response, 200, {
      ok: true,
      kind,
      answer: result.content,
      model: result.model,
      usage: result.usage,
      ms: Date.now() - started,
      balance: wallet ? wallet.balance : null,
      balanceError: wallet ? wallet.error : null,
    });
  } catch (error) {
    return sendJson(response, 200, { ok: false, kind, error: message(error), ms: Date.now() - started });
  }
}

async function handleBaseline(request, response) {
  if (request.method !== 'POST') return sendJson(response, 405, { ok: false, error: 'method not allowed' });
  state.baseline = null;
  saveState();
  return sendJson(response, 200, { ok: true, baseline: null });
}

async function handleUsage(request, response) {
  if (request.method !== 'GET') return sendJson(response, 405, { ok: false, error: 'method not allowed' });
  return sendJson(response, 200, { ok: true, usage: summarizeUsage() });
}

function registerRoutes(ctx) {
  const routes = [
    { path: `${API_PREFIX}/overview`, handler: (request, response) => handleOverview(request, response, ctx) },
    { path: `${API_PREFIX}/config`, handler: handleConfig },
    { path: `${API_PREFIX}/key`, handler: (request, response) => handleKey(request, response, ctx) },
    { path: `${API_PREFIX}/test`, handler: (request, response) => handleTest(request, response, ctx) },
    { path: `${API_PREFIX}/baseline`, handler: handleBaseline },
    { path: `${API_PREFIX}/usage`, handler: handleUsage },
  ];
  for (const route of routes) {
    ctx.effect(
      () => ctx.webServer.register({
        kind: 'exact',
        path: route.path,
        handler: async (request, response) => {
          if (!isTrustedRequest(request)) {
            return sendJson(response, 403, { ok: false, error: 'forbidden' });
          }
          try {
            return await route.handler(request, response);
          } catch (error) {
            console.error('[kimi-bridge] route failed:', route.path, error);
            return sendJson(response, 500, { ok: false, error: 'internal error' });
          }
        },
      }),
      `kimi-bridge route ${route.path}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Activation                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Activate the plugin.
 * @param {import('@deepseek-ai/cordis').Context} ctx plugin context.
 */
export function apply(ctx) {
  state = loadState();
  proxyCache = { at: 0, value: null };
  modelCache = { at: 0, value: null };
  kimBalanceCache = { at: 0, value: null };

  ctx.effect(() => {
    const disposers = makeTools(ctx).map((definition) => ctx.tools.register(definition));
    return () => {
      for (const dispose of disposers) dispose();
    };
  }, 'kimi-bridge tools');

  registerRoutes(ctx);
}

/** Internal surface used by the workspace test harness (test/host.mjs); not a plugin API. */
export const internal = {
  parseProxyAddress,
  htmlToText,
  requestText,
  findLocalProxy,
  envProxyUrl,
  systemProxy,
  fetchExitIp,
  callKimiChat,
};


