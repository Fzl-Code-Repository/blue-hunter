# BlueHunter 量化分析工作台

对标抖音博主「一只努力的小崽子」的 AlphaHunter 工作台（docs/reference/ 存原图 8 张），功能全覆盖并做四项超越：

1. **AI 咨询真调工具链** —— 问个股/问大盘，模型自己调用 quote/kline/flow/sector/news/calendar 取数，回答里可展开看到调了哪些工具、各花多少毫秒。
2. **可自配 AI 模型** —— provider / baseUrl / apiKey / model / temperature 多套配置随时切。
3. **账户中心 SSO** —— 接 F-All 用户中心（v2 RS256 JWKS 离线验签，v1 兜底），自选/组合/社区按用户隔离。
4. **动态效果** —— Canvas 粒子背景、数字滚动、流光边框、卡片悬浮、图表入场动画，亮/暗双主题。

## 跑起来
```bash
node server/server.js   # 端口 9600 → http://127.0.0.1:9600
```
零依赖（Node 18+ 自带 fetch）。数据源：腾讯行情/K线（主）+ 东财板块/资金流（备，自动重试与降级）。

## 结构
```
docs/    PRD.md 功能全清单 · API.md 前后端唯一契约 · reference/ 博主原图
server/  server.js 入口 · datasrc.js 数据层 · ai.js agent loop · uc.js 账户中心
web/     14 个页面 + app.css/app.js 共享层
data/    缓存与用户态 JSON
```

## ⚠️ 免责声明
所有行情、评分、信号、回测与 AI 回答**仅供研究与学习，不构成任何投资建议**。股市有风险，决策请独立判断并自负盈亏。
