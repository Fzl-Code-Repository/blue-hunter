// server.js — BlueHunter 入口（零依赖 Node 18+）
// 用法: node server/server.js  → http://127.0.0.1:9600
const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const D = require('./datasrc');
const AI = require('./ai');
const UC = require('./uc');

const PORT = process.env.PORT || 9600;
const WEB = path.join(__dirname, '..', 'web');
const STORE_FILE = path.join(__dirname, '..', 'data', 'store.json');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

// ---------- 本地用户态存储（自选/组合/社区/回测任务） ----------
let store = { watch: {}, portfolio: {}, posts: {}, comments: {}, likes: {}, backtests: {}, chains_custom: {} };
try { store = Object.assign(store, JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'))); } catch (e) {}
let saveT = null;
function saveStore() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(STORE_FILE, JSON.stringify(store)); } catch (e) {} }, 500); }
fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });

function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }
const ok = (res, data) => send(res, 200, { ok: true, data });
const fail = (res, error, code = 200) => send(res, code, { ok: false, error: String(error && error.message || error) });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const cs = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > 2e6) { reject(new Error('body too large')); req.destroy(); } cs.push(d); });
    req.on('end', () => { try { resolve(cs.length ? JSON.parse(Buffer.concat(cs).toString('utf8')) : {}); } catch (e) { reject(new Error('invalid JSON body')); } });
    req.on('error', reject);
  });
}
function user(req) { return req._user || 'guest'; }

// ---------- 产业链种子数据（8 条精编链，PRD §3；成分股用本机盯盘池+公开常识，涨跌实时回填） ----------
const CHAINS = [
  { id: 'ai_compute', name: '人工智能与算力产业链', tag: '科技算力', desc: '围绕智算中心核心硬件与基础设施：光芯片/高速PCB基材/光模块/算力芯片/AI服务器', segments: 9, nodes: [
    { id: 'up_pcb', name: 'PCB/CCL 基材', tier: 'up', stocks: ['sz002463', 'sh600183', 'sh603228'] },
    { id: 'up_optic', name: '光芯片/光器件', tier: 'up', stocks: ['sz300394', 'sh600487'] },
    { id: 'mid_module', name: '光模块/CPO', tier: 'mid', stocks: ['sz300308', 'sz300502', 'sz300394'] },
    { id: 'mid_chip', name: '算力芯片', tier: 'mid', stocks: ['sh688256', 'sh688041'] },
    { id: 'mid_server', name: 'AI 服务器/整机', tier: 'mid', stocks: ['sh601138', 'sz000977', 'sh603019'] },
    { id: 'down_idc', name: 'IDC/液冷/电源', tier: 'down', stocks: ['sz002837', 'sh603778'] },
  ], edges: [ { from: 'up_pcb', to: 'mid_server', note: '主板基材' }, { from: 'up_optic', to: 'mid_module', note: '光器件' }, { from: 'mid_module', to: 'down_idc', note: '数据中心互联' }, { from: 'mid_chip', to: 'mid_server', note: 'GPU/ASIC' } ] },
  { id: 'battery', name: '新能源锂电与储能产业链', tag: '新能源电池', desc: '上游锂/碳酸锂资源、中游正负极/电解液/隔膜与锂电设备、电芯与储能系统集成', segments: 7, nodes: [
    { id: 'up_li', name: '锂矿/碳酸锂', tier: 'up', stocks: ['sz002466', 'sh600381'] },
    { id: 'up_mat', name: '正极/负极/电解液', tier: 'up', stocks: ['sz002709', 'sh688005'] },
    { id: 'mid_cell', name: '电芯与电池', tier: 'mid', stocks: ['sz300750', 'sz002594'] },
    { id: 'mid_eq', name: '锂电设备', tier: 'mid', stocks: ['sz300457'] },
    { id: 'down_ess', name: '储能系统集成', tier: 'down', stocks: ['sz300274', 'sh688063'] },
  ], edges: [ { from: 'up_li', to: 'up_mat', note: '锂盐' }, { from: 'up_mat', to: 'mid_cell', note: '材料' }, { from: 'mid_cell', to: 'down_ess', note: '电芯' } ] },
  { id: 'semi', name: '半导体设备材料与芯片产业链', tag: '半导体芯片', desc: '国产自主可控与全球周期共振：材料/核心设备/晶圆制造/存储与功率/封测', segments: 6, nodes: [
    { id: 'up_mat', name: '硅片/光刻胶/电子特气', tier: 'up', stocks: ['sh688126', 'sz300346', 'sh603650'] },
    { id: 'up_eq', name: '设备（刻蚀/薄膜/测试）', tier: 'up', stocks: ['sz002371', 'sh688012', 'sh688082'] },
    { id: 'mid_fab', name: '晶圆代工', tier: 'mid', stocks: ['sh688981'] },
    { id: 'mid_design', name: '设计（数字/模拟/存储）', tier: 'mid', stocks: ['sh688256', 'sz300661', 'sh603986'] },
    { id: 'down_pack', name: '封测', tier: 'down', stocks: ['sz002185', 'sh600584', 'sz002156'] },
  ], edges: [ { from: 'up_mat', to: 'mid_fab', note: '材料' }, { from: 'up_eq', to: 'mid_fab', note: '设备' }, { from: 'mid_fab', to: 'down_pack', note: '晶圆' }, { from: 'mid_design', to: 'down_pack', note: '版图' } ] },
  { id: 'solar', name: '光伏与风电产业链', tag: '清洁能源', desc: '工业硅/多晶硅与光伏辅材、硅片/电池组件/逆变器、风电整机与海缆', segments: 6, nodes: [
    { id: 'up_si', name: '工业硅/多晶硅', tier: 'up', stocks: ['sh603267', 'sh688598'] },
    { id: 'mid_cell', name: '硅片/电池/组件', tier: 'mid', stocks: ['sh688303', 'sz002459'] },
    { id: 'mid_inv', name: '逆变器', tier: 'mid', stocks: ['sz300763', 'sh688718'] },
    { id: 'down_wind', name: '风电整机/海缆', tier: 'down', stocks: ['sh601615', 'sh603606'] },
  ], edges: [ { from: 'up_si', to: 'mid_cell', note: '硅料' }, { from: 'mid_cell', to: 'mid_inv', note: '组件配套' } ] },
  { id: 'ev', name: '新能源汽车与智能驾驶产业链', tag: '智能汽车', desc: '电动化与智能化双轮：三电核心、轻量化构件、高阶智驾传感器与域控、整车', segments: 4, nodes: [
    { id: 'up_part', name: '零部件/热管理', tier: 'up', stocks: ['sz002050', 'sh603786'] },
    { id: 'mid_ic', name: '智驾芯片/域控', tier: 'mid', stocks: ['sh688008', 'sz002920'] },
    { id: 'down_oem', name: '整车', tier: 'down', stocks: ['sz002594', 'sh601633', 'sh601127'] },
  ], edges: [ { from: 'up_part', to: 'down_oem', note: '零部件' }, { from: 'mid_ic', to: 'down_oem', note: '智驾方案' } ] },
  { id: 'robot', name: '人形机器人与工业自动化产业链', tag: '先进制造', desc: '稀土磁材与精密传感器、减速器/丝杠/伺服执行器、本体集成', segments: 4, nodes: [
    { id: 'up_mag', name: '磁材/传感', tier: 'up', stocks: ['sh600111', 'sz300663'] },
    { id: 'mid_act', name: '减速器/丝杠/伺服', tier: 'mid', stocks: ['sz002747', 'sh688017', 'sz300115'] },
    { id: 'down_body', name: '本体/集成', tier: 'down', stocks: ['sz300124', 'sh688165'] },
  ], edges: [ { from: 'up_mag', to: 'mid_act', note: '磁钢' }, { from: 'mid_act', to: 'down_body', note: '执行器' } ] },
  { id: 'med', name: '创新药与高端医疗器械产业链', tag: '医药健康', desc: '原料药与生物上游耗材、CXO外包、创新药企、高端影像与IVD器械', segments: 5, nodes: [
    { id: 'up_raw', name: '原料药/耗材', tier: 'up', stocks: ['sh603259', 'sz300122'] },
    { id: 'mid_cxo', name: 'CXO', tier: 'mid', stocks: ['sh603456', 'sz300347'] },
    { id: 'mid_drug', name: '创新药', tier: 'mid', stocks: ['sh600276', 'sz300760'] },
    { id: 'down_dev', name: '影像/IVD 器械', tier: 'down', stocks: ['sz300760', 'sh603301'] },
  ], edges: [ { from: 'up_raw', to: 'mid_cxo', note: '原料' }, { from: 'mid_cxo', to: 'mid_drug', note: '研发外包' } ] },
  { id: 'metal', name: '有色金属与基础化工周期产业链', tag: '周期资源', desc: '铜铝/黄金矿产、原油/煤炭能源、聚氨酯/磷氟化工/纯碱', segments: 5, nodes: [
    { id: 'up_mine', name: '铜铝/黄金矿', tier: 'up', stocks: ['sh601899', 'sh600547', 'sh600489'] },
    { id: 'up_energy', name: '原油/煤炭', tier: 'up', stocks: ['sh601857', 'sh601088'] },
    { id: 'mid_chem', name: '化工（聚氨酯/氟/磷/纯碱）', tier: 'mid', stocks: ['sh600309', 'sh600160', 'sh600096'] },
    { id: 'down_gas', name: '燃气/煤化工', tier: 'down', stocks: ['sh600227', 'sh600903'] },
  ], edges: [ { from: 'up_mine', to: 'mid_chem', note: '矿源' }, { from: 'up_energy', to: 'down_gas', note: '一次能源' } ] },
];

// ---------- 回测引擎（简易但真实：本地 K 线 + 5 套信号规则） ----------
function signalRules(name) {
  const R = {
    综合共振: { buy: (k, i) => k[i].close > k[i].high_5 && k[i].vol > k[i].vol_ma5 * 1.2 && k[i].ma5 > k[i].ma10, sell: (k, i) => k[i].close < k[i].ma10 },
    趋势突破: { buy: (k, i) => k[i].close >= Math.max(...k.slice(i - 20, i).map((x) => x.high)) && k[i].vol > k[i].vol_ma5 * 1.5, sell: (k, i) => k[i].close < k[i].ma20 },
    回调低吸: { buy: (k, i) => k[i].ma20 > k[i - 5]?.ma20 && Math.abs(k[i].close / k[i].ma20 - 1) < 0.02 && k[i].close > k[i - 1]?.close, sell: (k, i) => k[i].close > k[i].ma20 * 1.08 },
    超跌反弹: { buy: (k, i) => k[i].chg3 < -8 && k[i].close > k[i - 1]?.close, sell: (k, i) => k[i].chg3 > 6 },
    持仓风控: { buy: () => false, sell: (k, i) => k[i].close < k[i].ma20 * 0.93 },
  };
  return R[name] || R['综合共振'];
}
function enrichKline(rows) {
  const k = rows.map((r) => ({ ...r }));
  for (let i = 0; i < k.length; i++) {
    const closes = k.slice(0, i + 1).map((x) => x.close);
    k[i].ma5 = closes.length >= 5 ? closes.slice(-5).reduce((a, b) => a + b) / 5 : null;
    k[i].ma10 = closes.length >= 10 ? closes.slice(-10).reduce((a, b) => a + b) / 10 : null;
    k[i].ma20 = closes.length >= 20 ? closes.slice(-20).reduce((a, b) => a + b) / 20 : null;
    const vols = k.slice(0, i + 1).map((x) => x.vol);
    k[i].vol_ma5 = vols.length >= 5 ? vols.slice(-5).reduce((a, b) => a + b) / 5 : null;
    k[i].high_5 = Math.max(...k.slice(Math.max(0, i - 5), i).map((x) => x.high), 0);
    k[i].chg3 = i >= 3 ? (k[i].close / k[i - 3].close - 1) * 100 : 0;
  }
  return k;
}
async function runBacktest(cfg) {
  const scope = (cfg.scope || 'sz002185,sh600227,sh600183').split(/[,，\s]+/).filter(Boolean);
  const rule = signalRules(cfg.strategy);
  const fee = (cfg.fee ?? 0.0013);
  const maxPos = cfg.max_pos || 5;
  let cash = cfg.cash || 1e6;
  const pos = {}; const trades = []; const equityCurve = [];
  const allK = {};
  for (const code of scope) {
    const k = await D.kline(code, 250);
    if (k && k.length > 30) allK[code] = enrichKline(k);
  }
  const dates = [...new Set(Object.values(allK).flat().map((r) => r.date))].sort();
  const start = cfg.start || dates[0], end = cfg.end || dates[dates.length - 1];
  for (const d of dates.filter((x) => x >= start && x <= end)) {
    for (const [code, k] of Object.entries(allK)) {
      const i = k.findIndex((x) => x.date === d);
      if (i < 21) continue;
      if (pos[code]) {
        if (rule.sell(k, i)) { const p = k[i].close; cash += pos[code].sh * p * (1 - fee); trades.push({ code, date: d, side: 'sell', price: +p.toFixed(2), pnl: +((p / pos[code].cost - 1) * 100).toFixed(2) }); delete pos[code]; }
      } else if (Object.keys(pos).length < maxPos && rule.buy(k, i)) {
        const p = k[i].close; const sh = Math.floor(cash * 0.2 / p / 100) * 100;
        if (sh >= 100) { cash -= sh * p * (1 + fee); pos[code] = { sh, cost: p, date: d }; trades.push({ code, date: d, side: 'buy', price: +p.toFixed(2), sh }); }
      }
    }
    let mv = 0;
    for (const [code, p] of Object.entries(pos)) { const k = allK[code]; const row = k.find((x) => x.date === d) || k[k.length - 1]; mv += p.sh * row.close; }
    equityCurve.push({ date: d, equity: +(cash + mv).toFixed(0), cash: +cash.toFixed(0), hold: Object.keys(pos).length });
  }
  const eq = equityCurve.map((x) => x.equity);
  const peak = Math.max(...eq, cfg.cash || 1e6);
  const dd = eq.length ? Math.min(...eq.map((x) => (x / peak - 1))) * 100 : 0;
  const win = trades.filter((t) => t.side === 'sell' && t.pnl > 0).length;
  const sells = trades.filter((t) => t.side === 'sell').length;
  return {
    strategy: cfg.strategy, scope, period: [start, end], trades: trades.length, sells,
    win_rate: sells ? +((win / sells) * 100).toFixed(1) : null,
    final_equity: eq.length ? eq[eq.length - 1] : (cfg.cash || 1e6),
    total_return: +(((eq[eq.length - 1] || 1e6) / (cfg.cash || 1e6) - 1) * 100).toFixed(2),
    max_drawdown: +dd.toFixed(2), equity_curve: equityCurve, trade_log: trades.slice(-80),
    disclaimer: AI.DISCLAIMER,
  };
}

// ---------- 路由 ----------
const routes = [];
const route = (method, pattern, fn, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern + '$'), fn, auth: opts.auth, params: (pattern.match(/:(\w+)/g) || []).map((s) => s.slice(1)) });

// 行情
route('GET', '/api/quote', async (q) => await D.quote((q.codes || '').split(/[,，\s]+/).filter(Boolean)));
route('GET', '/api/kline', async (q) => await D.kline(q.code, +(q.days || 60)));
route('GET', '/api/indicators', async (q) => await D.indicators(q.code, +(q.days || 60)));
route('GET', '/api/flow', async (q) => await D.flow(q.code, +(q.days || 10)));
// 市场
route('GET', '/api/market/width', async () => ({ ...(await D.marketWidth()), sentiment: await D.sentiment() }));
route('GET', '/api/market/sectors', async (q) => await D.sectors(q.type || 'industry', +(q.top || 20)));
route('GET', '/api/market/sentiment', async () => await D.sentiment());
route('GET', '/api/market/news', async (q) => await D.news(+(q.limit || 30)));
route('GET', '/api/calendar', async (q) => await D.calendar(q.month || new Date().toISOString().slice(0, 7)));
route('GET', '/api/macro', async () => await D.macro());
route('GET', '/api/fund/overview', async () => {
  const idx = await D.quote(['sh510300', 'sh510500', 'sz159915', 'sh588000', 'sh512880', 'sz159995', 'sh513100', 'sh518880']);
  const up = idx.filter((r) => r.pct > 0).length, down = idx.filter((r) => r.pct < 0).length;
  return { etf_sample: idx, stat: { covered: idx.length, up, flat: idx.length - up - down, down, avg_pct: +(idx.reduce((a, r) => a + (r.pct || 0), 0) / (idx.length || 1)).toFixed(2) }, otc: null, note: 'ETF 取主流宽基/行业样本实时；场外净值源不可用时留空，不编造' };
});
route('GET', '/api/fund/hot', async (q) => await D.quote(['sh510300', 'sh588000', 'sz159995', 'sh512480', 'sh515790', 'sz159766', 'sh513100', 'sh518880', 'sh511010']));
// 雷达
route('GET', '/api/radar/intraday', async () => {
  const s = await D.sectors('concept', 30);
  const codes = ['sz002185', 'sh600584', 'sz002156', 'sh600522', 'sz002463', 'sh603228', 'sz002415', 'sh601899', 'sh600183', 'sh600227', 'sh600722', 'sh600967', 'sh600410', 'sz002709', 'sz002050', 'sz300308', 'sz300502', 'sh688981', 'sz002343', 'sh600715'];
  const qs = await D.quote(codes);
  const moves = qs.filter((q) => q.pct != null && Math.abs(q.pct) >= 3).map((q) => ({
    code: q.code, name: q.name, pct: q.pct, vol_ratio: q.vol_ratio,
    event: q.pct >= 9.8 && q.ask1_vol === 0 ? '封板' : q.pct >= 9.8 ? '涨停' : q.pct <= -9.8 ? '跌停' : q.pct > 0 ? '急拉' : '跳水',
    time: q.time,
  })).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  return { movers: moves, sectors: s ? s.slice(0, 10) : null, pool: qs };
});
route('GET', '/api/radar/auction', async () => ({ note: '竞价数据需 09:15-09:25 实时抓取，非该时段返回空；前端显示空态', points: [], dist: null }));
route('GET', '/api/radar/factors', async () => {
  const codes = ['sz002185', 'sh600584', 'sz002463', 'sh603228', 'sh600183', 'sz002415', 'sh601899', 'sh600522', 'sz002156', 'sh600227', 'sh600722', 'sh600967'];
  const qs = await D.quote(codes);
  const rows = [];
  for (const q of qs) {
    const ind = await D.indicators(q.code).catch(() => null);
    rows.push({ code: q.code, name: q.name, pct: q.pct, vol_ratio: q.vol_ratio, turn: q.turn, pe: q.pe, pos20: ind?.pos20, ma5: ind?.ma5, ma20: ind?.ma20, score: Math.round(Math.max(0, Math.min(100, 50 + (q.pct || 0) * 3 + ((q.vol_ratio || 1) - 1) * 8 - ((ind?.pos20 ?? 50) - 50) * 0.25))) });
  }
  return rows.sort((a, b) => b.score - a.score);
});
// 产业链
route('GET', '/api/chain/list', async () => CHAINS.map((c) => ({ id: c.id, name: c.name, tag: c.tag, desc: c.desc, segments: c.segments, stocks: new Set(c.nodes.flatMap((n) => n.stocks)).size })));
route('GET', '/api/chain/:id', async (q, p) => {
  const c = CHAINS.find((x) => x.id === p.id);
  if (!c) throw new Error('链不存在');
  const all = [...new Set(c.nodes.flatMap((n) => n.stocks))];
  const qs = await D.quote(all);
  const byCode = Object.fromEntries(qs.map((x) => [x.code, x]));
  return { ...c, nodes: c.nodes.map((n) => ({ ...n, stocks: n.stocks.map((code) => byCode[code]).filter(Boolean).map((x) => ({ code: x.code, name: x.name, pct: x.pct, main_net: null, price: x.price })) })) };
});
route('GET', '/api/chain/search', async (q) => {
  const kw = (q.q || '').trim();
  if (!kw) return [];
  const hitChains = CHAINS.filter((c) => c.name.includes(kw) || c.tag.includes(kw) || c.desc.includes(kw));
  const codeHit = /^(sh|sz|bj)?\d{6}$/.test(kw) ? await D.quote([/^(sh|sz|bj)/.test(kw) ? kw : (/^6/.test(kw) ? 'sh' : 'sz') + kw]).catch(() => []) : [];
  return { chains: hitChains.map((c) => ({ id: c.id, name: c.name })), stocks: codeHit, segments: CHAINS.flatMap((c) => c.nodes.filter((n) => n.name.includes(kw)).map((n) => ({ chain: c.id, chain_name: c.name, segment: n.name }))) };
});
// 信号
route('GET', '/api/signal/today', async () => {
  const pool = ['sz002185', 'sh600584', 'sz002463', 'sh603228', 'sh600183', 'sz002415', 'sh601899', 'sh600522', 'sz002156', 'sh600227', 'sh600722', 'sh600967', 'sh600410', 'sz300308'];
  const qs = await D.quote(pool);
  const out = [];
  for (const q of qs) {
    const k = enrichKline((await D.kline(q.code, 60).catch(() => [])) || []);
    if (k.length < 25) continue;
    const i = k.length - 1;
    for (const [name, rule] of Object.entries({ 综合共振: signalRules('综合共振'), 趋势突破: signalRules('趋势突破'), 回调低吸: signalRules('回调低吸'), 超跌反弹: signalRules('超跌反弹') })) {
      try { if (rule.buy(k, i)) out.push({ strategy: name, code: q.code, name: q.name, pct: q.pct, note: `${name} 触发于 ${k[i].date} 收盘，次日开盘参考`, price: q.price }); } catch (e) {}
    }
  }
  return out;
});
// 回测（异步任务表）
route('POST', '/api/backtest/run', async (q, p, body) => {
  const id = 'bt' + Date.now().toString(36);
  store.backtests[id] = { status: 'running', progress: 5, cfg: body, created: Date.now() };
  saveStore();
  runBacktest(body).then((report) => { store.backtests[id] = { status: 'done', progress: 100, cfg: body, report, created: Date.now() }; saveStore(); })
    .catch((e) => { store.backtests[id] = { status: 'error', progress: 100, cfg: body, error: String(e.message), created: Date.now() }; saveStore(); });
  return { task_id: id };
});
route('GET', '/api/backtest/task/:id', async (q, p) => {
  const t = store.backtests[p.id];
  if (!t) throw new Error('任务不存在');
  return { status: t.status, progress: t.progress, report: t.report, error: t.error };
});
// 自选
route('GET', '/api/watchlist', async (q, p, b, u) => {
  const list = store.watch[u] || [];
  const qs = list.length ? await D.quote(list.map((x) => x.code)) : [];
  const byCode = Object.fromEntries(qs.map((x) => [x.code, x]));
  return list.map((x) => ({ ...x, quote: byCode[x.code] || null }));
}, { auth: false });
route('POST', '/api/watchlist', async (q, p, body, u) => {
  const code = String(body.code || '').trim();
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('代码格式应为 sh600000 / sz000001');
  store.watch[u] = store.watch[u] || [];
  if (store.watch[u].some((x) => x.code === code)) return store.watch[u];
  const [qq] = await D.quote([code]);
  store.watch[u].push({ code, name: qq?.name || code, added: Date.now(), added_price: qq?.price ?? null, note: body.note || '', group: body.group || '默认' });
  saveStore(); return store.watch[u];
});
route('DELETE', '/api/watchlist', async (q, p, body, u) => {
  store.watch[u] = (store.watch[u] || []).filter((x) => x.code !== q.code);
  saveStore(); return store.watch[u];
});
// 组合
route('GET', '/api/portfolio', async (q, p, b, u) => {
  const rows = store.portfolio[u] || [];
  const qs = rows.length ? await D.quote([...new Set(rows.map((r) => r.code))]) : [];
  const byCode = Object.fromEntries(qs.map((x) => [x.code, x]));
  const withQ = rows.map((r) => { const x = byCode[r.code]; const pnl = x ? +((x.price - r.cost) * r.shares).toFixed(2) : null; return { ...r, quote: x, pnl, pnl_pct: x && r.cost ? +((x.price / r.cost - 1) * 100).toFixed(2) : null, mv: x ? +(x.price * r.shares).toFixed(0) : null }; });
  return { rows: withQ, total_mv: withQ.reduce((a, r) => a + (r.mv || 0), 0), total_pnl: +withQ.reduce((a, r) => a + (r.pnl || 0), 0).toFixed(2) };
});
route('POST', '/api/portfolio', async (q, p, body, u) => {
  const code = String(body.code || '').trim();
  if (!/^(sh|sz|bj)\d{6}$/.test(code)) throw new Error('代码格式错误');
  const shares = +body.shares, cost = +body.cost;
  if (!(shares > 0) || !(cost > 0)) throw new Error('股数/成本必须为正');
  store.portfolio[u] = store.portfolio[u] || [];
  const ex = store.portfolio[u].find((r) => r.code === code && r.group === (body.group || '默认'));
  if (ex) { const tot = ex.shares + shares; ex.cost = +((ex.cost * ex.shares + cost * shares) / tot).toFixed(4); ex.shares = tot; }
  else store.portfolio[u].push({ code, shares, cost, group: body.group || '默认', added: Date.now() });
  saveStore(); return store.portfolio[u];
});
route('PUT', '/api/portfolio', async (q, p, body, u) => {
  store.portfolio[u] = (body.rows || []).map((r) => ({ code: r.code, shares: +r.shares, cost: +r.cost, group: r.group || '默认', added: Date.now() }));
  saveStore(); return store.portfolio[u];
});
// 社区
route('GET', '/api/community/posts', async (q) => {
  const posts = Object.values(store.posts).sort((a, b) => b.id - a.id);
  const tab = q.tab || 'recommend';
  const sorted = tab === 'new' ? posts : tab === 'hot' ? posts.slice().sort((a, b) => (b.likes || 0) - (a.likes || 0)) : posts;
  return sorted.map((p) => ({ ...p, liked: undefined }));
});
route('POST', '/api/community/posts', async (q, p, body, u) => {
  const text = String(body.text || '').trim();
  if (!text) throw new Error('内容为空');
  const id = Date.now() + Math.floor(Math.random() * 1000);
  const codes = AI.extractCodes(text);
  store.posts[id] = { id, author: u, text: text.slice(0, 2000), kind: body.kind || '个股逻辑', stance: body.stance || 'neutral', codes, likes: 0, comments: [], time: new Date().toISOString().slice(0, 19).replace('T', ' ') };
  saveStore(); return store.posts[id];
});
route('POST', '/api/community/posts/:id/like', async (q, p, body, u) => {
  const post = store.posts[p.id]; if (!post) throw new Error('帖子不存在');
  const key = `${p.id}:${u}`;
  if (store.likes[key]) { delete store.likes[key]; post.likes = Math.max(0, (post.likes || 1) - 1); }
  else { store.likes[key] = 1; post.likes = (post.likes || 0) + 1; }
  saveStore(); return { likes: post.likes, liked: !!store.likes[key] };
});
route('POST', '/api/community/posts/:id/comment', async (q, p, body, u) => {
  const post = store.posts[p.id]; if (!post) throw new Error('帖子不存在');
  const text = String(body.text || '').trim().slice(0, 800);
  if (!text) throw new Error('评论为空');
  post.comments.push({ id: Date.now(), author: u, text, time: new Date().toISOString().slice(0, 19).replace('T', ' ') });
  saveStore(); return post.comments;
});
// AI
route('GET', '/api/ai/config', async () => AI.publicCfg(AI.loadCfg()));
route('PUT', '/api/ai/config', async (q, p, body) => {
  const cur = AI.loadCfg();
  if (body.active) cur.active = body.active;
  if (Array.isArray(body.profiles)) {
    cur.profiles = body.profiles.map((np) => {
      const old = cur.profiles.find((x) => x.id === np.id) || {};
      const merged = { ...old, ...np };
      merged.api_key = np.api_key && !String(np.api_key).includes('****') ? np.api_key : (old.api_key || '');
      return merged;
    });
  }
  AI.saveCfg(cur); return AI.publicCfg(cur);
});
route('POST', '/api/ai/ask', async (q, p, body) => await AI.ask(String(body.question || '').slice(0, 1200), body.ref || {}));
route('GET', '/api/ai/tools', async () => Object.entries(AI.TOOLS).map(([name, t]) => ({ name, desc: t.desc })));
// 账户
route('POST', '/api/auth/login', async (q, p, body) => await UC.login(String(body.username || ''), String(body.password || '')));
route('POST', '/api/auth/register', async (q, p, body) => await UC.register(String(body.username || ''), String(body.password || ''), body.nick));
route('GET', '/api/auth/me', async (q, p, b, u, req) => ({ user: req._user_obj || null, mode: UC.status().mode, anon: u === 'guest' }));
route('GET', '/api/uc/status', async () => { await UC.probe(); return UC.status(); });
// 元信息
route('GET', '/api/health', async () => ({ ts: new Date().toISOString(), uc: UC.status().mode, chains: CHAINS.length }));

// ---------- HTTP 服务 ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const setCors = () => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS'); };
  setCors();
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  // 鉴权（可选：无 token 则 guest，不阻塞）
  req._user = 'guest';
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    const v = await UC.verify(auth.slice(7).trim());
    if (v) { req._user = v.sub || v.name; req._user_obj = v; }
  }

  if (u.pathname.startsWith('/api/')) {
    const hit = routes.find((r) => r.method === req.method && r.re.test(u.pathname));
    if (!hit) return fail(res, '接口不存在: ' + u.pathname, 404);
    const p = {};
    if (hit.params.length) { const segs = u.pathname.match(hit.re); segs.slice(1).forEach((s, i) => p[hit.params[i]] = decodeURIComponent(s)); }
    const q = Object.fromEntries(u.searchParams);
    try {
      const body = (req.method === 'POST' || req.method === 'PUT') ? await readBody(req) : null;
      const data = await hit.fn(q, p, body, req._user, req);
      return ok(res, data);
    } catch (e) {
      console.error('[api]', u.pathname, e.message);
      return fail(res, e.message || '内部错误');
    }
  }

  // 静态
  let fp = path.join(WEB, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
  if (!fp.startsWith(WEB)) { res.writeHead(403); return res.end('forbidden'); }
  if (!/\./.test(fp)) fp += '.html';
  fs.readFile(fp, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('404 页面不存在（前端文件尚未生成，请先运行 web 部分）'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
    res.end(buf);
  });
});

server.listen(PORT, () => {
  console.log(`BlueHunter 工作台 → http://127.0.0.1:${PORT}`);
  console.log(`账户中心模式探测中… 产业链 ${CHAINS.length} 条 · AI 工具 ${Object.keys(AI.TOOLS).length} 个`);
});
