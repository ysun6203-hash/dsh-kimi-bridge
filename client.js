/**
 * Kimi Bridge · Client half.
 *
 * One settings page under 设置 → Kimi 桥:
 *   - the combined wallet (Kimi + DSH) against the shared budget;
 *   - the API key (stored in the Host credential store) and model wiring;
 *   - proxy probing with the real exit IP, so "VPN works" is measured;
 *   - recent usage, token counts, and the four tools this plugin exposes.
 */
window.__ModuleLoader__.load({
  id: '@local/kimi-bridge',
  factory(require) {
    const React = require('react');
    const { useCallback, useEffect, useMemo, useRef, useState } = React;
    const h = React.createElement;

    const NS = 'kimi-bridge';
    const API = '/api/kimi-bridge';
    const STYLE_ID = 'dsh-kimi-bridge-styles';

    let translate = (key) => key;

    /* ------------------------------------------------------------------ */
    /* Dictionaries                                                        */
    /* ------------------------------------------------------------------ */
    const zh = {
      nav: 'Kimi',
      title: 'Kimi 桥 · 双通道',
      lead: '把 Kimi 接成随手可用的第二大脑：kimi_chat 直接问 Moonshot，vpn_fetch 经本地代理抓外网，两边钱包合在一页盯着花。',
      loading: '正在读状态…',
      refresh: '刷新',
      retry: '重试',
      failed: '读取失败：',
      saved: '已保存',
      saving: '保存中…',
      budgetTitle: '总预算',
      budgetCombined: '合计',
      budgetOf: '预算',
      budgetKimi: 'Kimi 钱包',
      budgetDsh: 'DSH 钱包',
      budgetCash: '现金',
      budgetVoucher: '代金券',
      budgetSpent: '较基线已花',
      budgetTopUp: '较基线多了',
      budgetReset: '重设基线',
      budgetNoBaseline: '两边余额都读到后自动记一次基线',
      budgetUnavailable: '暂时读不到',
      keyTitle: 'Kimi 钥匙',
      keyEnv: '已配置（环境变量 MOONSHOT_API_KEY）',
      keyStored: '已配置（本机凭据库）',
      keyMissing: '未配置',
      keyPlaceholder: 'sk-...',
      keySave: '保存钥匙',
      keyClear: '清除',
      keyHint: '优先级：环境变量 MOONSHOT_API_KEY ＞ 本机凭据库。钥匙只存在凭据库，不写进设置文件。',
      modelTitle: '模型与接口',
      modelLabel: '默认模型',
      modelRefresh: '拉取模型列表',
      modelTemperature: '温度',
      modelBaseUrl: '接口地址',
      modelSave: '保存配置',
      modelTest: '测试连接',
      modelTesting: '正在问 Kimi…',
      modelTestOk: '通了',
      modelTestFail: '没通',
      proxyTitle: '代理 / VPN',
      proxyLabel: '代理地址',
      proxyPlaceholder: '留空 = 自动探测 127.0.0.1:7890 等',
      proxyEnv: '环境变量',
      proxyDetected: '已探测到',
      proxyNone: '未探测到本地代理',
      proxyProbe: '探测出口',
      proxyProbing: '探测中…',
      proxyHint: '用 Clash / v2rayN / mihomo 的 HTTP(mixed) 端口。vpn_fetch 默认走它；kimi_chat 直连失败才回退到它。',
      proxyExit: '出口 IP',
      proxyDirect: '直连出口',
      proxyRecommended: '推荐',
      proxyChanged: '出口已切换，代理生效',
      usageTitle: '用量',
      usageToday: '今日调用',
      usageTotal: '累计调用',
      usageTokens: '累计 tokens',
      usageFailed: '失败',
      usageEmpty: '还没有调用记录',
      usageTime: '时间',
      usageModel: '模型',
      usageResult: '结果',
      usageOk: '成功',
      usageError: '失败',
      toolsTitle: '模型能用的工具',
      toolsChat: 'kimi_chat',
      toolsChatHint: '问 Kimi 一个问题，带 token 用量和余额。',
      toolsBalance: 'kimi_balance',
      toolsBalanceHint: '查 Kimi 与 DSH 余额的合计。',
      toolsFetch: 'vpn_fetch',
      toolsFetchHint: '经本地代理抓网页，转成可读正文。',
      toolsProbe: 'vpn_probe',
      toolsProbeHint: '探测可用代理、出口 IP 与延迟。',
      toolsStateFile: '状态文件',
      toolsHint: '在对话里直接说「问 Kimi …」「用代理抓这个网页」，模型会调用它们。',
      noModels: '（没有模型列表）',
      keySaved: '钥匙已保存',
      keyCleared: '钥匙已清除',
      configSaved: '配置已保存',
      baselineReset: '基线已重设',
      testDone: '测试完成',
      errorPrefix: '出错了：',
    };

    const en = {
      nav: 'Kimi',
      title: 'Kimi Bridge · two channels',
      lead: 'Kimi as a second brain: kimi_chat asks Moonshot directly, vpn_fetch reads the web through your local proxy, and both wallets are watched on one page.',
      loading: 'Reading state…',
      refresh: 'Refresh',
      retry: 'Retry',
      failed: 'Could not load: ',
      saved: 'Saved',
      saving: 'Saving…',
      budgetTitle: 'Shared budget',
      budgetCombined: 'Combined',
      budgetOf: 'of',
      budgetKimi: 'Kimi wallet',
      budgetDsh: 'DSH wallet',
      budgetCash: 'cash',
      budgetVoucher: 'voucher',
      budgetSpent: 'Spent since baseline',
      budgetTopUp: 'Added since baseline',
      budgetReset: 'Reset baseline',
      budgetNoBaseline: 'A baseline is recorded once both balances are readable',
      budgetUnavailable: 'not readable right now',
      keyTitle: 'Kimi key',
      keyEnv: 'Configured (env MOONSHOT_API_KEY)',
      keyStored: 'Configured (local credential store)',
      keyMissing: 'Not configured',
      keyPlaceholder: 'sk-...',
      keySave: 'Save key',
      keyClear: 'Clear',
      keyHint: 'Priority: env MOONSHOT_API_KEY > local credential store. The key never enters the settings file.',
      modelTitle: 'Model and endpoint',
      modelLabel: 'Default model',
      modelRefresh: 'Fetch model list',
      modelTemperature: 'Temperature',
      modelBaseUrl: 'Base URL',
      modelSave: 'Save config',
      modelTest: 'Test connection',
      modelTesting: 'Asking Kimi…',
      modelTestOk: 'Reachable',
      modelTestFail: 'Unreachable',
      proxyTitle: 'Proxy / VPN',
      proxyLabel: 'Proxy address',
      proxyPlaceholder: 'empty = auto-detect 127.0.0.1:7890 and friends',
      proxyEnv: 'Environment',
      proxyDetected: 'Detected',
      proxyNone: 'No local proxy detected',
      proxyProbe: 'Probe exit',
      proxyProbing: 'Probing…',
      proxyHint: 'Use the HTTP (mixed) port of Clash / v2rayN / mihomo. vpn_fetch uses it by default; kimi_chat falls back to it only when direct fails.',
      proxyExit: 'Exit IP',
      proxyDirect: 'Direct exit',
      proxyRecommended: 'Recommended',
      proxyChanged: 'Exit changed — the proxy is in effect',
      usageTitle: 'Usage',
      usageToday: 'Calls today',
      usageTotal: 'Calls total',
      usageTokens: 'Tokens total',
      usageFailed: 'Failed',
      usageEmpty: 'No calls yet',
      usageTime: 'Time',
      usageModel: 'Model',
      usageResult: 'Result',
      usageOk: 'ok',
      usageError: 'failed',
      toolsTitle: 'Tools the model can call',
      toolsChat: 'kimi_chat',
      toolsChatHint: 'Ask Kimi one question; returns usage and wallet.',
      toolsBalance: 'kimi_balance',
      toolsBalanceHint: 'Kimi + DSH wallet total.',
      toolsFetch: 'vpn_fetch',
      toolsFetchHint: 'Fetch a page through the proxy as readable text.',
      toolsProbe: 'vpn_probe',
      toolsProbeHint: 'Find working proxies, exit IPs and latency.',
      toolsStateFile: 'State file',
      toolsHint: 'Say “ask Kimi …” or “fetch this page through the proxy” in a session and the model calls them.',
      noModels: '(no models)',
      keySaved: 'Key saved',
      keyCleared: 'Key cleared',
      configSaved: 'Config saved',
      baselineReset: 'Baseline reset',
      testDone: 'Test finished',
      errorPrefix: 'Error: ',
    };

    /* ------------------------------------------------------------------ */
    /* Styles                                                              */
    /* ------------------------------------------------------------------ */
    const CSS = `
.kb-page{display:flex;flex-direction:column;gap:14px;max-width:760px;min-width:0}
.kb-head{display:flex;align-items:flex-start;gap:10px;min-width:0}
.kb-head-main{flex:1;min-width:0}
.kb-title{font-size:15px;font-weight:650;line-height:1.4;color:var(--dsw-alias-label-primary)}
.kb-lead{margin-top:4px;font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary)}
.kb-card{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.kb-card-head{display:flex;align-items:center;gap:8px}
.kb-card-title{font-size:12.5px;font-weight:650;color:var(--dsw-alias-label-primary)}
.kb-card-spacer{flex:1}
.kb-hint{font-size:11px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.kb-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.kb-field{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.kb-field[data-fixed="true"]{flex:0 0 auto;min-width:130px}
.kb-label{font-size:11px;color:var(--dsw-alias-label-secondary)}
.kb-input{width:100%;box-sizing:border-box;height:30px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}
.kb-input:focus{border-color:var(--dsw-alias-brand-primary)}
.kb-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;padding:0 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer;transition:border-color .12s ease,background .12s ease}
.kb-btn:hover{border-color:var(--dsw-alias-brand-primary)}
.kb-btn:disabled{opacity:.55;cursor:default}
.kb-btn[data-kind="primary"]{border-color:transparent;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-label-on-brand,#fff)}
.kb-btn[data-kind="quiet"]{border-color:transparent;background:transparent;color:var(--dsw-alias-label-secondary)}
.kb-btn[data-kind="quiet"]:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.kb-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:10.5px;line-height:1.7;font-weight:600}
.kb-badge[data-tone="ok"]{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.kb-badge[data-tone="warn"]{color:var(--dsw-alias-state-warning-primary);background:color-mix(in srgb,var(--dsw-alias-state-warning-primary) 14%,transparent)}
.kb-badge[data-tone="err"]{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.kb-badge[data-tone="muted"]{color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}
.kb-money{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.kb-money-main{font-size:24px;font-weight:680;letter-spacing:.01em;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.kb-money-sub{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.kb-bar{position:relative;height:7px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.kb-bar-fill{position:absolute;inset:0 auto 0 0;border-radius:999px;background:var(--dsw-alias-brand-primary);transition:width .3s ease}
.kb-bar-fill[data-tone="low"]{background:var(--dsw-alias-state-warning-primary)}
.kb-bar-fill[data-tone="empty"]{background:var(--dsw-alias-state-error-primary)}
.kb-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.kb-tile{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base)}
.kb-tile-label{font-size:10.5px;color:var(--dsw-alias-label-secondary)}
.kb-tile-value{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}
.kb-tile-note{font-size:10px;color:var(--dsw-alias-label-secondary)}
.kb-list{display:flex;flex-direction:column;gap:6px}
.kb-proxy-row{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;background:var(--dsw-alias-bg-base);font-size:11px;color:var(--dsw-alias-label-secondary)}
.kb-proxy-url{font-family:ui-monospace,Consolas,monospace;color:var(--dsw-alias-label-primary);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kb-proxy-ip{flex:none;font-variant-numeric:tabular-nums}
.kb-table{width:100%;border-collapse:collapse;font-size:11px}
.kb-table th{text-align:left;padding:3px 6px;color:var(--dsw-alias-label-secondary);font-weight:500;border-bottom:1px solid var(--dsw-alias-border-l1)}
.kb-table td{padding:3px 6px;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.kb-table td[data-err="true"]{color:var(--dsw-alias-state-error-primary)}
.kb-tools{display:flex;flex-direction:column;gap:4px}
.kb-tool{display:flex;align-items:baseline;gap:8px;font-size:11.5px}
.kb-tool-name{font-family:ui-monospace,Consolas,monospace;font-size:11px;color:var(--dsw-alias-brand-primary);flex:none;min-width:92px}
.kb-tool-desc{color:var(--dsw-alias-label-secondary)}
.kb-error{padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 9%,transparent);color:var(--dsw-alias-state-error-primary);font-size:11.5px;word-break:break-word}
.kb-note{padding:6px 9px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 9%,transparent);color:var(--dsw-alias-state-success-primary);font-size:11.5px}
.kb-mono{font-family:ui-monospace,Consolas,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);word-break:break-all}
@media (max-width:560px){.kb-grid{grid-template-columns:1fr}}
`;

    function ensureStyles() {
      if (typeof document === 'undefined') return;
      if (document.getElementById(STYLE_ID)) return;
      const element = document.createElement('style');
      element.id = STYLE_ID;
      element.textContent = CSS;
      document.head.appendChild(element);
    }

    /* ------------------------------------------------------------------ */
    /* API helpers                                                         */
    /* ------------------------------------------------------------------ */
    async function apiGet(path) {
      const response = await fetch(path, { headers: { accept: 'application/json' }, cache: 'no-store' });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload || payload.ok === false) {
        throw new Error((payload && payload.error) || `HTTP ${response.status}`);
      }
      return payload;
    }

    async function apiSend(method, path, body) {
      const response = await fetch(path, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: 'no-store',
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok || !payload || payload.ok === false) {
        throw new Error((payload && payload.error) || `HTTP ${response.status}`);
      }
      return payload;
    }

    /* ------------------------------------------------------------------ */
    /* Format helpers                                                      */
    /* ------------------------------------------------------------------ */
    function pad(value) {
      return String(value).padStart(2, '0');
    }

    function money(value) {
      if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
      return Number(value).toFixed(2);
    }

    function clockText(ms) {
      if (!Number.isFinite(Number(ms)) || Number(ms) <= 0) return '—';
      const date = new Date(Number(ms));
      return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    function tokenText(value) {
      return Number(value || 0).toLocaleString('en-US');
    }

    function proxyRow(t, row) {
      return h('div', { className: 'kb-proxy-row', key: row.url },
        h('span', { className: 'kb-proxy-url' }, row.url),
        row.ok
          ? h(React.Fragment, null,
              h('span', { className: 'kb-proxy-ip' }, `${row.exitIp || '?'}${row.country ? ` · ${row.country}${row.city ? ` ${row.city}` : ''}` : ''}`),
              h('span', { className: 'kb-badge', 'data-tone': 'ok' }, `${row.ms}ms`))
          : h('span', { className: 'kb-badge', 'data-tone': 'muted' }, row.error || '—'));
    }

    /* ------------------------------------------------------------------ */
    /* Settings page                                                       */
    /* ------------------------------------------------------------------ */
    function Panel(props) {
      const t = (props && typeof props.t === 'function') ? props.t : translate;
      const [data, setData] = useState(null);
      const [form, setForm] = useState({ model: '', baseUrl: '', temperature: 0.3, proxy: '' });
      const [keyDraft, setKeyDraft] = useState('');
      const [error, setError] = useState('');
      const [busy, setBusy] = useState('');
      const [notice, setNotice] = useState('');
      const [probe, setProbe] = useState(null);
      const [probeBusy, setProbeBusy] = useState(false);
      const [testResult, setTestResult] = useState(null);
      const [testBusy, setTestBusy] = useState(false);
      const formDirty = useRef(false);
      const noticeTimer = useRef(0);

      const flash = useCallback((text) => {
        setNotice(text);
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(''), 2400);
      }, []);

      const applyData = useCallback((payload, forceForm) => {
        setData(payload);
        if (forceForm || !formDirty.current) {
          formDirty.current = false;
          setForm({
            model: payload.config.model,
            baseUrl: payload.config.baseUrl,
            temperature: payload.config.temperature,
            proxy: payload.config.proxy,
          });
        }
      }, []);

      const load = useCallback(async (silent) => {
        if (!silent) setBusy('load');
        try {
          const payload = await apiGet(`${API}/overview`);
          applyData(payload, !silent);
          setError('');
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          if (!silent) setBusy('');
        }
      }, [applyData]);

      useEffect(() => {
        load(false);
      }, [load]);

      useEffect(() => {
        const timer = window.setInterval(() => {
          load(true);
        }, 60000);
        return () => {
          window.clearInterval(timer);
          window.clearTimeout(noticeTimer.current);
        };
      }, [load]);

      const patchForm = useCallback((patch) => {
        formDirty.current = true;
        setForm((current) => ({ ...current, ...patch }));
      }, []);

      const saveConfig = useCallback(async () => {
        setBusy('config');
        try {
          const payload = await apiSend('POST', `${API}/config`, { config: { ...form } });
          formDirty.current = false;
          flash(t('configSaved'));
          applyData({ ...data, config: payload.config }, true);
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setBusy('');
        }
      }, [applyData, data, flash, form, t]);

      const saveKey = useCallback(async () => {
        const value = keyDraft.trim();
        if (value === '') return;
        setBusy('key');
        try {
          await apiSend('POST', `${API}/key`, { apiKey: value });
          setKeyDraft('');
          flash(t('keySaved'));
          await load(true);
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setBusy('');
        }
      }, [flash, keyDraft, load, t]);

      const clearKey = useCallback(async () => {
        setBusy('key');
        try {
          await apiSend('DELETE', `${API}/key`);
          flash(t('keyCleared'));
          await load(true);
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setBusy('');
        }
      }, [flash, load, t]);

      const runProbe = useCallback(async () => {
        setProbeBusy(true);
        setProbe(null);
        try {
          const payload = await apiSend('POST', `${API}/test`, { kind: 'proxy', proxy: form.proxy || '' });
          setProbe(payload.result);
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setProbeBusy(false);
        }
      }, [form.proxy]);

      const runKimiTest = useCallback(async () => {
        setTestBusy(true);
        setTestResult(null);
        try {
          await saveConfig().catch(() => undefined);
          const payload = await apiSend('POST', `${API}/test`, { kind: 'kimi' });
          setTestResult(payload);
          await load(true);
        } catch (failure) {
          setTestResult({ ok: false, error: String(failure && failure.message ? failure.message : failure) });
        } finally {
          setTestBusy(false);
        }
      }, [load, saveConfig]);

      const refreshModels = useCallback(async () => {
        setBusy('models');
        try {
          const payload = await apiSend('POST', `${API}/test`, { kind: 'models' });
          if (data) setData({ ...data, models: payload.models });
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setBusy('');
        }
      }, [data]);

      const resetBaseline = useCallback(async () => {
        setBusy('baseline');
        try {
          await apiSend('POST', `${API}/baseline`, {});
          flash(t('baselineReset'));
          await load(true);
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure));
        } finally {
          setBusy('');
        }
      }, [flash, load, t]);

      const modelOptions = useMemo(() => {
        const list = Array.isArray(data && data.models) ? data.models.slice() : [];
        if (form.model && !list.includes(form.model)) list.unshift(form.model);
        return list;
      }, [data, form.model]);

      if (data === null) {
        return h('div', { className: 'kb-page' },
          h('p', { className: 'kb-hint' }, busy === 'load' ? t('loading') : t('loading')),
          error !== '' ? h('div', { className: 'kb-error' }, `${t('failed')}${error}`) : null);
      }

      const kimiBalance = data.kimi && data.kimi.balance ? data.kimi.balance : null;
      const kimiAvailable = kimiBalance && typeof kimiBalance.available === 'number' ? kimiBalance.available : null;
      const dshCny = data.dsh && typeof data.dsh.cny === 'number' ? data.dsh.cny : null;
      const combined = typeof data.combined === 'number' ? data.combined : null;
      const budget = Number(data.budget) || 0;
      const ratio = combined !== null && budget > 0 ? Math.min(100, Math.max(0, (combined / budget) * 100)) : 0;
      const barTone = combined === null ? 'empty' : ratio <= 15 ? 'low' : '';
      const spent = data.baseline && combined !== null && Number.isFinite(Number(data.baseline.total))
        ? Math.round((Number(data.baseline.total) - combined) * 100) / 100
        : null;

      const keyState = data.key && data.key.configured
        ? (data.key.source === 'env' ? t('keyEnv') : t('keyStored'))
        : t('keyMissing');

      const usage = data.usage || { total: 0, today: 0, tokens: 0, failed: 0, entries: [] };

      return h('div', { className: 'kb-page' },
        h('div', { className: 'kb-head' },
          h('div', { className: 'kb-head-main' },
            h('div', { className: 'kb-title' }, t('title')),
            h('div', { className: 'kb-lead' }, t('lead'))),
          h('button', {
            type: 'button',
            className: 'kb-btn',
            'data-kind': 'quiet',
            disabled: busy === 'load',
            onClick: () => load(false),
          }, busy === 'load' ? t('loading') : t('refresh'))),

        error !== '' ? h('div', { className: 'kb-error' }, `${t('errorPrefix')}${error}`) : null,
        notice !== '' ? h('div', { className: 'kb-note' }, notice) : null,

        /* ---------------------------------------------------------- */
        /* Shared budget                                              */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('budgetTitle')),
            h('span', { className: 'kb-card-spacer' }),
            h('span', { className: 'kb-badge', 'data-tone': combined === null ? 'warn' : 'muted' },
              spent === null ? t('budgetNoBaseline')
                : spent >= 0 ? `${t('budgetSpent')} ¥${money(spent)}`
                  : `${t('budgetTopUp')} ¥${money(-spent)}`)),
          h('div', { className: 'kb-money' },
            h('span', { className: 'kb-money-main' }, `¥${money(combined)}`),
            h('span', { className: 'kb-money-sub' }, `/ ¥${money(budget)} ${t('budgetOf')}`)),
          h('div', { className: 'kb-bar' },
            h('div', { className: 'kb-bar-fill', 'data-tone': barTone, style: { width: `${ratio}%` } })),
          h('div', { className: 'kb-grid' },
            h('div', { className: 'kb-tile' },
              h('span', { className: 'kb-tile-label' }, t('budgetKimi')),
              h('span', { className: 'kb-tile-value' }, kimiAvailable === null ? '—' : `¥${money(kimiAvailable)}`),
              h('span', { className: 'kb-tile-note' },
                kimiBalance
                  ? `${t('budgetCash')} ¥${money(kimiBalance.cash)} · ${t('budgetVoucher')} ¥${money(kimiBalance.voucher)}`
                  : (data.kimi && data.kimi.error) || t('budgetUnavailable'))),
            h('div', { className: 'kb-tile' },
              h('span', { className: 'kb-tile-label' }, t('budgetDsh')),
              h('span', { className: 'kb-tile-value' }, dshCny === null ? '—' : `¥${money(dshCny)}`),
              h('span', { className: 'kb-tile-note' },
                data.dsh && data.dsh.available ? 'DeepSeek Harness' : (data.dsh && data.dsh.error) || t('budgetUnavailable')))),
          h('div', { className: 'kb-row' },
            h('button', {
              type: 'button',
              className: 'kb-btn',
              'data-kind': 'quiet',
              disabled: busy === 'baseline' || spent === null,
              onClick: resetBaseline,
            }, t('budgetReset')))),

        /* ---------------------------------------------------------- */
        /* Key                                                        */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('keyTitle')),
            h('span', { className: 'kb-badge', 'data-tone': data.key && data.key.configured ? 'ok' : 'warn' }, keyState)),
          h('div', { className: 'kb-row' },
            h('div', { className: 'kb-field' },
              h('input', {
                className: 'kb-input',
                type: 'password',
                autoComplete: 'off',
                spellCheck: false,
                placeholder: t('keyPlaceholder'),
                value: keyDraft,
                onChange: (event) => setKeyDraft(event.target.value),
              })),
            h('button', {
              type: 'button',
              className: 'kb-btn',
              'data-kind': 'primary',
              disabled: busy === 'key' || keyDraft.trim() === '',
              onClick: saveKey,
            }, busy === 'key' ? t('saving') : t('keySave')),
            data.key && data.key.configured && data.key.source !== 'env'
              ? h('button', {
                  type: 'button',
                  className: 'kb-btn',
                  'data-kind': 'quiet',
                  disabled: busy === 'key',
                  onClick: clearKey,
                }, t('keyClear'))
              : null),
          h('div', { className: 'kb-hint' }, t('keyHint'))),

        /* ---------------------------------------------------------- */
        /* Model + endpoint                                           */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('modelTitle')),
            h('span', { className: 'kb-card-spacer' }),
            h('button', { type: 'button', className: 'kb-btn', 'data-kind': 'quiet', disabled: busy === 'models', onClick: refreshModels },
              busy === 'models' ? t('loading') : t('modelRefresh'))),
          h('div', { className: 'kb-row' },
            h('div', { className: 'kb-field' },
              h('span', { className: 'kb-label' }, t('modelLabel')),
              h('select', {
                className: 'kb-input',
                value: form.model,
                onChange: (event) => patchForm({ model: event.target.value }),
              }, modelOptions.length === 0
                ? h('option', { value: '' }, t('noModels'))
                : modelOptions.map((model) => h('option', { key: model, value: model }, model)))),
            h('div', { className: 'kb-field', 'data-fixed': 'true' },
              h('span', { className: 'kb-label' }, t('modelTemperature')),
              h('input', {
                className: 'kb-input',
                type: 'number',
                min: 0,
                max: 2,
                step: 0.1,
                value: form.temperature,
                onChange: (event) => patchForm({ temperature: Number(event.target.value) }),
              }))),
          h('div', { className: 'kb-field' },
            h('span', { className: 'kb-label' }, t('modelBaseUrl')),
            h('input', {
              className: 'kb-input',
              type: 'text',
              spellCheck: false,
              value: form.baseUrl,
              onChange: (event) => patchForm({ baseUrl: event.target.value }),
            })),
          h('div', { className: 'kb-row' },
            h('button', {
              type: 'button',
              className: 'kb-btn',
              'data-kind': 'primary',
              disabled: busy === 'config',
              onClick: saveConfig,
            }, busy === 'config' ? t('saving') : t('modelSave')),
            h('button', {
              type: 'button',
              className: 'kb-btn',
              disabled: testBusy,
              onClick: runKimiTest,
            }, testBusy ? t('modelTesting') : t('modelTest'))),
          testResult !== null
            ? h('div', { className: testResult.ok ? 'kb-note' : 'kb-error' },
                testResult.ok
                  ? `${t('modelTestOk')} ｜ ${testResult.answer || ''} ｜ ${testResult.model || ''} ｜ ${testResult.ms || 0} ms ｜ ¥${money(testResult.balance && testResult.balance.available)}`
                  : `${t('modelTestFail')}：${testResult.error || ''}`)
            : null),

        /* ---------------------------------------------------------- */
        /* Proxy                                                      */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('proxyTitle')),
            h('span', { className: 'kb-card-spacer' }),
            h('span', { className: 'kb-badge', 'data-tone': probe && probe.recommended ? 'ok' : 'muted' },
              probe && probe.recommended ? `${t('proxyRecommended')} ${probe.recommended}` : t('proxyNone'))),
          h('div', { className: 'kb-row' },
            h('div', { className: 'kb-field' },
              h('span', { className: 'kb-label' }, t('proxyLabel')),
              h('input', {
                className: 'kb-input',
                type: 'text',
                spellCheck: false,
                placeholder: t('proxyPlaceholder'),
                value: form.proxy,
                onChange: (event) => patchForm({ proxy: event.target.value }),
              })),
            h('button', {
              type: 'button',
              className: 'kb-btn',
              disabled: probeBusy,
              onClick: runProbe,
            }, probeBusy ? t('proxyProbing') : t('proxyProbe'))),
          h('div', { className: 'kb-row' },
            h('span', { className: 'kb-hint' },
              `${t('proxyEnv')}：${data.proxy.env || '—'} ｜ ${t('proxyDetected')}：${data.proxy.detected || '—'}`)),
          probe !== null
            ? h('div', { className: 'kb-list' },
                (probe.candidates || []).map((row) => proxyRow(t, row)),
                probe.direct
                  ? h('div', { className: 'kb-proxy-row' },
                      h('span', { className: 'kb-proxy-url' }, t('proxyDirect')),
                      h('span', { className: 'kb-proxy-ip' }, probe.direct.exitIp || '?'),
                      h('span', { className: 'kb-badge', 'data-tone': 'muted' }, `${probe.direct.ms || 0}ms`))
                  : null,
                probe.changed ? h('div', { className: 'kb-hint' }, t('proxyChanged')) : null)
            : null,
          h('div', { className: 'kb-hint' }, t('proxyHint'))),

        /* ---------------------------------------------------------- */
        /* Usage                                                      */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('usageTitle')),
            h('span', { className: 'kb-card-spacer' }),
            h('span', { className: 'kb-hint' },
              `${t('usageToday')} ${usage.today} ｜ ${t('usageTotal')} ${usage.total} ｜ ${t('usageTokens')} ${tokenText(usage.tokens)} ｜ ${t('usageFailed')} ${usage.failed}`)),
          usage.entries && usage.entries.length > 0
            ? h('table', { className: 'kb-table' },
                h('thead', null,
                  h('tr', null,
                    h('th', null, t('usageTime')),
                    h('th', null, t('usageModel')),
                    h('th', null, 'in'),
                    h('th', null, 'out'),
                    h('th', null, 'ms'),
                    h('th', null, t('usageResult')))),
                h('tbody', null,
                  usage.entries.map((entry, index) => h('tr', { key: `${entry.at}-${index}` },
                    h('td', null, clockText(entry.at)),
                    h('td', null, entry.model),
                    h('td', null, tokenText(entry.promptTokens)),
                    h('td', null, tokenText(entry.completionTokens)),
                    h('td', null, entry.ms || 0),
                    h('td', { 'data-err': entry.ok === false ? 'true' : 'false' }, entry.ok === false ? t('usageError') : t('usageOk'))))))
            : h('div', { className: 'kb-hint' }, t('usageEmpty'))),

        /* ---------------------------------------------------------- */
        /* Tools + state file                                         */
        /* ---------------------------------------------------------- */
        h('section', { className: 'kb-card' },
          h('div', { className: 'kb-card-head' },
            h('span', { className: 'kb-card-title' }, t('toolsTitle'))),
          h('div', { className: 'kb-tools' },
            h('div', { className: 'kb-tool' },
              h('span', { className: 'kb-tool-name' }, t('toolsChat')),
              h('span', { className: 'kb-tool-desc' }, t('toolsChatHint'))),
            h('div', { className: 'kb-tool' },
              h('span', { className: 'kb-tool-name' }, t('toolsBalance')),
              h('span', { className: 'kb-tool-desc' }, t('toolsBalanceHint'))),
            h('div', { className: 'kb-tool' },
              h('span', { className: 'kb-tool-name' }, t('toolsFetch')),
              h('span', { className: 'kb-tool-desc' }, t('toolsFetchHint'))),
            h('div', { className: 'kb-tool' },
              h('span', { className: 'kb-tool-name' }, t('toolsProbe')),
              h('span', { className: 'kb-tool-desc' }, t('toolsProbeHint')))),
          h('div', { className: 'kb-hint' }, t('toolsHint')),
          h('div', { className: 'kb-mono' }, `${t('toolsStateFile')}：${data.stateFile || ''}`)));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ensureStyles();
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'kimi-bridge dictionaries');
        const t = ctx.locale.bind(NS);
        translate = t;
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'kimi-bridge',
          order: 55,
          label: () => t('nav'),
          locale: NS,
          inject: () => ({ t }),
        }, Panel));
      },
    };
  },
});
