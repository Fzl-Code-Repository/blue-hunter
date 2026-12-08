// datasrc.js — BlueHunter 数据层（零依赖）
// 铁律（本机数月实盘验证）：腾讯 qt.gtimg.cn / ifzq.gtimg.cn 最稳；东财 push2 盘前/收盘后常挂，必须重试+降级，绝不允许编造数字。
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CACHE_FILE = path.join(__dirname, '..', 'data', 'cache.json');
const cache = { mem: {} };
function loadDisk() { try { cache.mem = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch (e) { cache.mem = {}; } }
let flushT = null;
function saveDisk() { clearTimeout(flushT); flushT = setTimeout(() => { try { fs.writeFileSync(CACHE_FILE, JSON.stringify(cache.mem)); } catch (e) {} }, 3000); }
loadDisk();

async function cached(key, ttlMs, fn) {
  const c = cache.mem[key];
  if (c && Date.now() - c.t < ttlMs) return c.v;
  const v = await fn();
  if (v != null) { cache.mem[key] = { t: Date.now(), v }; saveDisk(); }
  return v;
}

function fetchText(url, { gbk = false, timeout = 8000, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, timeout, agent: false,
      headers: { 'User-Agent': UA, Referer: 'https://gu.qq.com/', ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve(gbk ? new TextDecoder('gbk').decode(buf) : buf.toString('utf8'));
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
  });
}
async function fetchJSON(url, opts = {}) {
  const t = await fetchText(url, opts);
  return JSON.parse(t.replace(/\/\*callback[^\)]*\)\//g, '').replace(/^[^({]*\(/, '').replace(/\)[;]?\s*$/, '') || t);
}

// ---------- 腾讯实时行情 ----------
// 字段：3现价 4昨收 5开盘 6量(手) 30时间 32涨跌% 33高 34低 38换手 39PE 49量比 51均价 9买一价 10买一量 19卖一价 20卖一量 47涨停 48跌停 37成交额(万)
function parseTencent(raw) {
  const out = [];
  for (const line of raw.split('\n')) {
    const m = line.match(/v_(\w+)="(.*)"/);
    if (!m || !m[2]) continue;
    const f = m[2].split('~');
    if (f.length < 50) continue;
    const num = (x) => { const v = parseFloat(x); return Number.isFinite(v) ? v : null; };
    out.push({
      code: m[1], name: f[1], price: num(f[3]), prev: num(f[4]), open: num(f[5]),
      vol: num(f[6]), high: num(f[33]), low: num(f[34]), pct: num(f[32]),
      turn: num(f[38]), pe: num(f[39]), vol_ratio: num(f[49]), avg: num(f[51]),
      amount: num(f[37]), // 万元
      bid1: num(f[9]), bid1_vol: num(f[10]), ask1: num(f[19]), ask1_vol: num(f[20]),
      limit_up: num(f[47]), limit_down: num(f[48]),
      time: f[30],
    });
  }
  return out;
}
async function quote(codes) {
  if (!codes || !codes.length) return [];
  return cached('q:' + codes.join(','), 5000, async () => {
    const raw = await fetchText('http://qt.gtimg.cn/q=' + codes.join(','), { gbk: true });
    return parseTencent(raw);
  });
}

// ---------- 日K ----------
// 首选 proxy.finance.qq.com/newfqkline（行内带成交额，索引8=万元），失败回落 web.ifzq/fqkline
async function kline(code, days = 60) {
  return cached('k:' + code + ':' + days, 3600e3, async () => {
    try {
      const j = await fetchJSON(`https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${code},day,,,${days},qfq`);
      const d = j?.data?.[code];
      const rows = d?.qfqday || d?.day || [];
      if (rows.length) return rows.map((r) => ({ date: r[0], open: +r[1], close: +r[2], high: r[3] != null ? +r[3] : +r[2], low: r[4] != null ? +r[4] : +r[2], vol: +r[5], amount_wan: r[8] != null ? +r[8] : null }));
    } catch (e) {}
    const j = await fetchJSON(`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,,,${days},qfq`);
    const d = j?.data?.[code];
    const rows = d?.qfqday || d?.day || [];
    return rows.map((r) => ({ date: r[0], open: +r[1], close: +r[2], high: +r[3], low: +r[4], vol: +r[5], amount_wan: null }));
  });
}

function ma(arr, n) { if (arr.length < n) return null; let s = 0; for (let i = arr.length - n; i < arr.length; i++) s += arr[i]; return +(s / n).toFixed(3); }
async function indicators(code, days = 60) {
  const k = await kline(code, Math.max(days, 60));
  if (!k || !k.length) return null;
  const closes = k.map((r) => r.close);
  const last = closes[closes.length - 1];
  const win = k.slice(-20);
  const h20 = Math.max(...win.map((r) => r.high)), l20 = Math.min(...win.map((r) => r.low));
  return {
    price: last,
    ma5: ma(closes, 5), ma10: ma(closes, 10), ma20: ma(closes, 20), ma60: ma(closes, 60),
    high20: h20, low20: l20, pos20: h20 > l20 ? +(((last - l20) / (h20 - l20)) * 100).toFixed(1) : 50,
    chg5: closes.length > 5 ? +((last / closes[closes.length - 6] - 1) * 100).toFixed(2) : null,
    chg20: closes.length > 20 ? +((last / closes[closes.length - 21] - 1) * 100).toFixed(2) : null,
  };
}

// ---------- 东财（板块/资金流）：重试 + 失败返回 null ----------
async function emJSON(url, tries = 2) {
  for (let i = 0; i < tries; i++) {
    try {
      const j = await fetchJSON(url, { timeout: 6000, headers: { Referer: 'https://quote.eastmoney.com/' } });
      if (j?.data) return j.data;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}
async function sectors(type = 'industry', top = 20) {
  const t = type === 'concept' ? '3' : '2';
  return cached(`s:${type}:${top}`, 60e3, async () => {
    const d = await emJSON(`https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=${top}&po=1&np=1&fltt=2&invt=2&fid=f3&fs=m:90+t:${t}&fields=f3,f12,f14,f62,f128,f136`);
    if (!d?.diff) return null;
    return d.diff.map((r) => ({
      code: r.f12, name: r.f14, pct: typeof r.f3 === 'number' ? r.f3 : null,
      main_net: typeof r.f62 === 'number' ? +(r.f62 / 1e8).toFixed(2) : null,
      leader: r.f128 ? { name: r.f128, pct: typeof r.f136 === 'number' ? r.f136 : null } : null,
    })).filter((r) => r.pct != null);
  });
}
async function flow(code, days = 10) {
  const secid = (code.startsWith('sh') ? '1.' : '0.') + code.slice(2);
  return cached(`f:${code}`, 300e3, async () => {
    const d = await emJSON(`https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=${days}&klt=101&secid=${secid}&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55&end=20500101`);
    if (!d?.klines) return null;
    return d.klines.map((s) => {
      const p = s.split(',');
      return { date: p[0], main: +(p[1] / 1e8).toFixed(3), elg: +(p[2] / 1e8).toFixed(3), big: +(p[3] / 1e8).toFixed(3), mid: +(p[4] / 1e8).toFixed(3), small: +(p[5] / 1e8).toFixed(3) };
    });
  });
}
// 全市场宽度：涨跌家数（腾讯 index 拉不动全 A，用东财 clist 统计，失败则 null）
async function marketWidth() {
  return cached('w:all', 30e3, async () => {
    const d = await emJSON('https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=1.000001,0.399001,0.399006&fields=f2,f3,f4,f6', 2);
    const s = await sectors('industry', 60);
    let main_net = null;
    if (s) { const sum = s.reduce((a, r) => a + (r.main_net || 0), 0); main_net = +sum.toFixed(1); }
    return {
      indices: d ? d.diff.map((r) => ({ code: String(r.f13) + '.' + r.f2?.toString(), pct: r.f3, amount: r.f6 ? +(r.f6 / 1e8).toFixed(0) : null })) : null,
      main_net, source: s ? 'eastmoney' : 'partial',
    };
  });
}

// ---------- 情绪温度（规则引擎，PRD §1） ----------
// 涨跌广度用「跨行业 60 只代表性样本」而不是板块榜（板块榜是排序后的 topN，全是涨的，会虚高）
const BREADTH_SAMPLE = ['sh600519','sz000858','sh601318','sh600036','sz300750','sh688981','sz002415','sh600584','sz002185','sz002156','sh600522','sz002463','sh600183','sh603228','sh601899','sh600030','sz300059','sh601166','sz000725','sh600745','sz002475','sh601012','sz300124','sh600893','sz002050','sh601633','sz002594','sh600048','sz300760','sh600276','sh603259','sz000338','sh601857','sh600028','sh600227','sh600722','sh600967','sh601606','sz002747','sh688017','sz300308','sz300502','sh600487','sz000977','sh601138','sh600111','sh603799','sz002466','sh600547','sh601088','sz002709','sh603456','sz300763','sh601615','sz000063','sh600060','sz002371','sh688012','sh603650','sz000625'];
async function sentiment() {
  return cached('sent:v1', 60e3, async () => {
    const s = await sectors('concept', 60);
    const pool = await quote(BREADTH_SAMPLE).catch(() => []);
    let up = 0, down = 0, flat = 0, limitUp = 0, limitDown = 0;
    for (const q of pool) {
      if (q.pct == null) continue;
      if (q.pct > 0.001) up++; else if (q.pct < -0.001) down++; else flat++;
      if (q.limit_up != null && q.price >= q.limit_up - 0.001) limitUp++;
      if (q.limit_down != null && q.price <= q.limit_down + 0.001) limitDown++;
    }
    const w = await marketWidth();
    const net = w?.main_net ?? (s ? +s.reduce((a, r) => a + (r.main_net || 0), 0).toFixed(1) : 0);
    const scored = up + down > 0 ? (up / (up + down)) * 100 : 50;
    let score = 0.55 * scored + Math.max(-25, Math.min(25, net * 0.04)) + (limitUp - limitDown) * 1.5;
    score = Math.round(Math.max(0, Math.min(100, score)));
    const label = score < 20 ? '极冷' : score < 35 ? '冰点' : score < 55 ? '中性' : score < 75 ? '偏热' : '过热';
    const alerts = [];
    if (net < -300) alerts.push({ type: 'flow', text: `主力资金净流出扩大 ${Math.abs(net).toFixed(1)} 亿` });
    if (score < 35) alerts.push({ type: 'ice', text: '情绪冰点，接力承压，注意控仓' });
    if (score > 75) alerts.push({ type: 'hot', text: '情绪偏热，追高需防兑现' });
    return { score, label, delta_prev: 0, alerts, breadth: { up, down, flat, sample: up + down + flat, limit_up: limitUp, limit_down: limitDown }, main_net: net };
  });
}

// ---------- 交易日历 ----------
const HOLIDAYS_2026 = new Set(['2026-01-01','2026-01-02','2026-01-03','2026-02-16','2026-02-17','2026-02-18','2026-02-19','2026-02-20','2026-04-06','2026-05-01','2026-05-04','2026-05-05','2026-06-19','2026-09-25','2026-10-01','2026-10-02','2026-10-05','2026-10-06','2026-10-07','2026-10-08','2027-01-01']);
function isTradingDay(d) { const w = d.getDay(); return w >= 1 && w <= 5 && !HOLIDAYS_2026.has(d.toISOString().slice(0, 10)); }
async function calendar(month) {
  return cached('cal:' + month, 3600e3, async () => {
    const [y, m] = month.split('-').map(Number);
    const days = [];
    const nDays = new Date(y, m, 0).getDate();
    const k = await kline('sh000001', 90).catch(() => null);
    const byDate = {}; if (k) for (const r of k) byDate[r.date] = r;
    for (let d = 1; d <= nDays; d++) {
      const dt = new Date(Date.UTC(y, m - 1, d));
      const ds = dt.toISOString().slice(0, 10);
      const row = { date: ds, is_trading: isTradingDay(dt), pct: null, amount: null, events: [] };
      if (byDate[ds]) {
        const prevIdx = k.findIndex((r) => r.date === ds) - 1;
        row.pct = prevIdx >= 0 ? +((byDate[ds].close / k[prevIdx].close - 1) * 100).toFixed(2) : null;
        row.amount = byDate[ds].amount_wan != null ? +(byDate[ds].amount_wan / 1e4).toFixed(0) : null; // 万元→亿元
        row.events.push({ kind: 'trade', text: `${row.pct > 0 ? '涨' : '跌'} ${row.pct}%` });
      }
      days.push(row);
    }
    const trading = days.filter((r) => r.is_trading);
    return { days, trading_count: trading.length, rest_count: days.length - trading.length };
  });
}

// ---------- 宏观罗盘（腾讯外盘码） ----------
const MACRO_CODES = [
  ['A50期货', 'hfCHINA', '富时中国A50期指'], ['布伦特原油', 'hfOIL', '美元/桶'],
  ['纽约黄金', 'hf_GC', '美元/盎司'], ['伦敦金', 'hf_XAU', '美元/盎司'],
  ['美元指数', 'hfDXY?', '点'],
];
async function macro() {
  return cached('macro', 15e3, async () => {
    const out = [];
    // 腾讯外盘：hf_ 系列
    const raw = await fetchText('http://qt.gtimg.cn/q=hf_GC,hf_XAU,hf_SI,hf_OIL,hf_CHA50CFD', { gbk: true }).catch(() => '');
    for (const line of raw.split('\n')) {
      const m = line.match(/v_(\w+)="(.*)"/); if (!m || !m[2]) continue;
      const f = m[2].split('~');
      const map = { hf_GC: ['纽约黄金', '美元/盎司'], hf_XAU: ['伦敦金', '美元/盎司'], hf_SI: ['纽约银', '美元/盎司'], hf_OIL: ['布伦特原油', '美元/桶'], hf_CHA50CFD: ['富时A50期货', '点'] };
      const meta = map[m[1]]; if (!meta) continue;
      out.push({ key: m[1], name: meta[0], unit: meta[1], value: parseFloat(f[0]), pct: parseFloat(f[7]) || 0, time: f[5] || '', source: 'TENCENT' });
    }
    // A股指数 + 恒生：常规码
    const idx = await quote(['sh000001', 'sz399001', 'sz399006', 'hkHSI', 'sh000688']).catch(() => []);
    for (const q of idx) out.push({ key: q.code, name: q.name, unit: '点', value: q.price, pct: q.pct, time: q.time, source: 'TENCENT' });
    return out;
  });
}

// ---------- 快讯（新浪 7x24） ----------
async function news(limit = 30) {
  return cached('news', 120e3, async () => {
    try {
      const j = await fetchJSON('https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=' + limit + '&r=' + Math.random());
      return (j?.result?.data || []).map((r) => ({ time: (r.create_time || '').slice(0, 19), title: r.title, source: r.media_name || '新浪', url: r.url }));
    } catch (e) { return null; }
  });
}

module.exports = { quote, kline, indicators, sectors, flow, marketWidth, sentiment, calendar, macro, news, isTradingDay, cached, fetchText, fetchJSON, emJSON };
