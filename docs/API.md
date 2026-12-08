# BlueHunter API 契约 v1（前后端唯一接口面）

Base: `http://127.0.0.1:9600`。统一响应：成功 `{ok:true,data:...}`，失败 `{ok:false,error:"..."}`。所有价格字段为 number，百分比为 number（不带%）。时间 `YYYY-MM-DD HH:mm:ss`。

## 行情
- `GET /api/quote?codes=sz002185,sh600227` → `[{code,name,price,prev,open,high,low,pct,vol,amount,turn,pe,vol_ratio,avg,bid1,bid1_vol,ask1,ask1_vol,limit_up,limit_down,time}]`
- `GET /api/kline?code=sz002185&days=60` → `[{date,open,close,high,low,vol}]`（qfq）
- `GET /api/indicators?code=...&days=60` → `{ma5,ma10,ma20,ma60,pos20,high20,low20,chg5,chg20}`（pos20=20日区间百分位0-100）
- `GET /api/flow?code=...&days=10` → `[{date,main,elg,big,mid,small}]` 单位亿元（东财 fflow，失败时 `data:null` + error 提示，前端要能空态）

## 市场
- `GET /api/market/width` → `{up,down,flat,limit_up,limit_down,blown(炸板数),blown_rate,amount(亿),main_net(亿),median_pct}`
- `GET /api/market/sectors?type=industry|concept&order=up|flow&top=20` → `[{name,code,pct,main_net,leader:{name,pct}}]`
- `GET /api/market/sentiment` → `{score(0-100),label(极冷/冰点/中性/偏热/过热),delta_prev,concentration(最高连板),ladder,alerts:[{type,text}]}`（规则引擎：涨跌比/炸板率/主力净额/连板高度加权）
- `GET /api/market/news?limit=30` → `[{time,title,source,url}]`
- `GET /api/calendar?month=2026-12` → `[{date,is_trading,pct,amount,events:[{kind,text}]}]` + 月统计
- `GET /api/macro` → 宏观罗盘卡数组 `[{key,name,value,pct,unit,time,source}]`（A50/纳期/恒指/CNH/DXY/伦敦金/上金所/布油 + 全球指数网格）
- `GET /api/fund/overview` → ETF/LOF 盘口统计 + 场外净值统计 + 分类计数
- `GET /api/fund/hot?type=etf|otc` → 热门榜

## 雷达
- `GET /api/radar/auction?date=` → 竞价走势(分钟点)+涨跌分布直方桶+上涨下跌家数
- `GET /api/radar/intraday` → 异动列表 `[{code,name,pct,vol_ratio,event(急拉/跳水/封板/炸板),time}]`
- `GET /api/radar/factors?date=` → 每日因子库排行

## 产业链
- `GET /api/chain/list` → 8 条精编链 `[{id,name,tier_color,segments,stocks,desc}]`
- `GET /api/chain/:id` → `{nodes:[{id,name,tier:up|mid|down,stocks:[{code,name,pct,main_net}]}],edges:[{from,to,note}]}`
- `GET /api/chain/search?q=光模块` → 命中链/环节/个股

## 策略/回测
- `GET /api/signal/today` → 5 套信号触发列表
- `POST /api/backtest/run` body `{strategy,scope,cost,fee,start,end,cash,benchmark,max_pos}` → `{task_id}`；`GET /api/backtest/task/:id` → `{status,progress,report?}`（异步，本地 JSON 任务表）

## 自选/组合/社区（需登录头 `Authorization: Bearer <jwt>`）
- `GET|POST|DELETE /api/watchlist` ；`GET|POST|PUT /api/portfolio`
- `GET /api/community/posts?tab=recommend|follow|new|hot`；`POST /api/community/posts`；`POST /api/community/posts/:id/like|comment`
- 鉴权：RS256 JWT 离线验签（JWKS 缓存），v2 用户中心 http://127.0.0.1:8081，探测失败回落 v1 http://127.0.0.1:8788（HMAC）。前端复用 `login-widget.html` 模式。

## AI
- `GET/PUT /api/ai/config` → `[{id,label,provider,base_url,model,temperature,enabled}]`（apiKey 只 PUT 不回显，返回打码）
- `POST /api/ai/ask` body `{question, ref:{type:stock|market|sector, code?}}` → `{answer,tools_called:[{tool,args,ms}],disclaimer}`
  - 后端 agent loop：把 `quote/kline/indicators/flow/sectors/news/calendar` 作为 function schema 给模型，最多 6 轮工具调用，最终回答强制追加免责声明。

## 前端页面（web/）
`index.html`(市场总览) `radar.html` `chain.html` `fund.html` `macro.html` `screener.html` `watchlist.html` `signal.html` `portfolio.html` `backtest.html` `calendar.html` `community.html` `settings.html` `stock.html?code=`（个股详情）
共享：`app.css`（主题变量+动效）、`app.js`（导航/指数条/主题/请求封装/数字滚动/粒子背景）。
