# Kimi 桥 · Kimi Bridge

把 Kimi 接成随手可用的第二大脑，同时给你一条经本地代理的翻墙抓取通道，并把 **DSH 与 Kimi 的余额合在一页**盯着花——这是「6.7 元总预算」真正需要看的那张表。

![设置页顶部](docs/panel-top.png)

## 两个通道

| 通道 | 工具 | 做什么 | 怎么走网络 |
|---|---|---|---|
| Kimi | `kimi_chat` | 向 Moonshot API 提问：第二意见、写长文、审稿、翻译、JSON 输出 | 直连优先；失败自动回退到本机代理 |
| Kimi | `kimi_balance` | Kimi 余额 + DSH 余额 + 合计 + 预算 | 同上 |
| VPN | `vpn_fetch` | 抓网页并转成可读正文 / Markdown | 默认走本机代理；没有代理时直连 |
| VPN | `vpn_probe` | 扫描常见代理端口，测出口 IP、国家城市、延迟，并给出直连出口对比 | 逐个代理实测 |

代理实现是 Node 内置 `net` + `tls` 手写的 HTTP CONNECT 隧道，**不依赖 undici**（本地目录安装的插件解析不到 profile 的 `node_modules`，这一点专门测过）。

## 设置页

设置 → **Kimi**：

- **总预算**：Kimi 钱包（现金 + 代金券）+ DSH 钱包 = 合计 / 预算，进度条随余额变短；「较基线已花」用真实余额差算，不编单价。
- **Kimi 钥匙**：优先读环境变量 `MOONSHOT_API_KEY`，其次本机凭据库（`credentials` 服务的 `api-key` 记录），不写进设置文件。
- **模型与接口**：默认模型、温度、接口地址（默认 `https://api.moonshot.cn/v1`），可一键拉取 `/v1/models` 的真实列表，可「测试连接」发一条最小请求。
- **代理 / VPN**：填 Clash / v2rayN / mihomo 的 HTTP(mixed) 端口；留空则自动探测 `127.0.0.1` 的 7890 / 7897 / 10809 / 1080 / 8889 / 2080 / 10801。点「探测出口」会给出每个代理的出口 IP 与直连出口对比。
- **用量**：今日/累计调用、tokens、失败数，最近 20 条调用明细（耗时、模型、结果）。

![用量与工具](docs/panel-usage.png)

## 验证记录（2026-11-27）

| 项 | 结果 |
|---|---|
| `kimi_chat` 真调用 | `kimi-k3.1-pro` 返回中文回答；96 in / 166 out，5.3 s |
| JSON 模式 | `{"ok": true}`，145 in / 88 out |
| `kimi_balance` | Kimi ¥60.87（现金 ¥47.94 / 代金券 ¥12.94）+ DSH ¥55.99 |
| `vpn_probe`（代理未开） | 7 个常见端口均未监听；直连出口 183.192.29.22 |
| `vpn_fetch` | 百度首页 16 827 → 158 字净化；菜鸟教程正文 20 931 字，标题/链接/列表保留 |
| CONNECT 隧道 | 起本地测试代理，HTTPS 200 / 16 827 B，plain HTTP 200，均通过 |
| 错误路径 | 坏 token → HTTP 401 解析出 `Invalid Authentication`；推理模型拒 temperature → 自动去参重试 |
| 设置页 | 设置 → Kimi：预算、钥匙、模型、代理、用量、工具六张卡片全部渲染；插件页图标/标题/描述正常 |

## 安装

需要一个能装本地插件的 DSH profile。

**桌面版**：设置 → 插件 → 安装本地插件，选这个目录（桌面端 profile 由应用管理，不能用 `dsh plugin --profile desktop`）。

**命令行**（`dsh web` 或自定义 profile，把 `web` 换成你的 profile 名）：

```powershell
# 从 GitHub 安装（当前主要方式）
dsh plugin --profile web add "github:ysun6203-hash/dsh-kimi-bridge"

# 或直接从目录
dsh plugin --profile web add "file:D:\path\to\dsh-kimi-bridge"

# npm 包发布后
dsh plugin --profile web add dsh-kimi-bridge
```

装完**完全重启 DSH**（Host 工具在宿主启动时装配，刷新页面不够）。

API Key：优先读环境变量（重启 DSH 生效），也可以直接在「设置 → Kimi」里填，存进本机凭据库：

```powershell
[Environment]::SetEnvironmentVariable('MOONSHOT_API_KEY', 'sk-...', 'User')
```

## 数据

- 设置与用量：`%USERPROFILE%\.dsh\kimi-bridge\state.json`（不含钥匙）。
- 钥匙：DSH 凭据库，键 `kimi-bridge:api-key`。
- 删除插件：Plugin Manager 里卸载；`state.json` 留在 `~/.dsh/kimi-bridge/` 可按需删除。

## 安全边界

- 设置页接口只接受本机 loopback + 同源请求（与 session-greeter 同一套判定）。
- 没有把余额/钥匙写进会话日志；工具输出只带可公开的元数据。
- `vpn_fetch` 允许访问内网地址——这是本机工具，模型能跑的 PowerShell 本来也能访问；不放宽到 `file://` 等协议。

## 已知限制

- 没有 API Key 时 `kimi_chat` / `kimi_balance` 会明确报「未配置」；`vpn_*` 不受影响。
- 余额接口按 Moonshot 开放平台 `/v1/users/me/balance` 实现；若平台改路径会报 HTTP 状态码。
- 代理只支持 HTTP/HTTPS CONNECT（Clash 的 mixed 端口即可）；SOCKS5-only 的端口需要先开 mixed 或 HTTP 端口。
