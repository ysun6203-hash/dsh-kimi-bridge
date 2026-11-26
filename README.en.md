# Kimi Bridge for DeepSeek Harness

Kimi as a second brain, plus a proxy channel for the open web, in one plugin.

**Two channels, four tools:**

| Tool | What it does |
|---|---|
| `kimi_chat` | Ask Moonshot (`api.moonshot.cn`) directly: second opinions, drafting, review, translation, JSON output. Direct first, local proxy as fallback. |
| `kimi_balance` | Kimi wallet + DSH wallet + combined total against a budget. |
| `vpn_fetch` | Fetch a page through your local HTTP proxy (Clash / v2rayN / mihomo mixed port) and return readable text or Markdown. Direct when no proxy is running. |
| `vpn_probe` | Scan common local proxy ports, measure exit IP, country and latency, and compare with the direct exit. |

The proxy transport is a hand-written HTTP CONNECT tunnel on `node:net` + `node:tls` — no `undici` dependency, and no package resolution surprises for plugin bundles.

## Settings page

**Settings → Kimi** shows both wallets on one page: combined balance against a budget, amount spent measured from real balance deltas (no invented per-token pricing), API-key state, model/endpoint, proxy probing with a real exit IP, and recent usage.

![settings page](docs/panel-top.png)

## Install

```powershell
dsh plugin --profile web add "github:ysun6203-hash/dsh-kimi-bridge"
# or from a local directory
dsh plugin --profile web add "file:D:\\path\\to\\dsh-kimi-bridge"
```

Restart DSH after installing. Set `MOONSHOT_API_KEY` in the environment, or paste the key in **Settings → Kimi** (stored in the host credential store, never in the settings file).

## Notes

- `vpn_fetch` accepts private addresses on purpose: this is a local tool, and the agent can already reach them through a shell.
- The settings API only accepts loopback + same-origin requests.
- SOCKS5-only proxy ports are not supported; use the mixed/HTTP port.
- Verified against DSH `0.2.2-rc` with `kimi-k3.1-pro`.

## License

MIT
