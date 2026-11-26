# Changelog

## 1.0.0 — 2026-11-27

- 首个版本：Host 工具 `kimi_chat` / `kimi_balance` / `vpn_fetch` / `vpn_probe`。
- 手写 HTTP CONNECT 隧道（node:net + node:tls），无第三方依赖；支持 Clash / v2rayN / mihomo 的 HTTP(mixed) 端口。
- 代理自动发现：环境变量 → Windows 系统代理（读注册表 + ProxyEnable）→ 常见端口扫描，5 分钟缓存。
- 设置页「Kimi 桥 · 双通道」：Kimi + DSH 合计余额与预算进度、余额差算已花、钥匙状态、模型/接口/温度、代理探测（真实出口 IP）、用量明细、工具说明。
- API Key 三来源：环境变量 `MOONSHOT_API_KEY` 优先，其次本机凭据库（`kimi-bridge:api-key`）。
- 兼容推理模型：自动丢弃 `temperature` 并重试；区分「思考占满 max_tokens」与空回答。
- 使用统计：每次调用记录模型、输入/输出 token、耗时、成败，最多 500 条。
