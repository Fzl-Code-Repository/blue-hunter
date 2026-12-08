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

// 情绪分历史（按交易日存一个文件，用于真实差分 delta_prev；不进 cache.json，避免 TTL 语义混淆）
const HIST_FILE = path.join(__dirname, '..', 'data', 'sentiment_hist.json');
function loadHist() { try { return JSON.parse(fs.readFileSync(HIST_FILE, 'utf8')) || {}; } catch (e) { return {}; } }
function saveHist(h) {
  const keys = Object.keys(h).sort();
  if (keys.length > 90) for (const k of keys.slice(0, keys.length - 90)) delete h[k]; // 只留 90 个交易日
  fs.writeFileSync(HIST_FILE, JSON.stringify(h));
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
      amount: f[37] != null && Number.isFinite(parseFloat(f[37])) ? +(parseFloat(f[37]) / 1e4).toFixed(2) : null, // 腾讯 f[37] 是万元，统一换算成「亿」对外（前端 mock、screener、fmt.amt 全按亿）
      bid1: num(f[9]), bid1_vol: num(f[10]), ask1: num(f[19]), ask1_vol: num(f[20]),
      limit_up: num(f[47]), limit_down: num(f[48]),
      time: (() => { const t = String(f[30] || ''); return /^\d{14}$/.test(t) ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6, 8)} ${t.slice(8, 10)}:${t.slice(10, 12)}:${t.slice(12, 14)}` : t; })(),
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
// 东财 push2 单域名会间歇性 socket hang up（本机实测 push2 挂、82.push2/push2his 通），
// 所以按域名镜像轮转重试；每次调用先试上次成功的那个。
let emFails = 0, emBreakUntil = 0;
const EM_HOSTS = ['push2.eastmoney.com', '82.push2.eastmoney.com', '48.push2.eastmoney.com', 'push2his.eastmoney.com'];
let emHostIdx = 0;
async function emJSON(url, tries = 2) {
  let u;
  try { u = new URL(url); } catch (e) { return null; }
  if (!/eastmoney\.com$/.test(u.hostname)) {
    for (let i = 0; i < tries; i++) {
      try { const j = await fetchJSON(url, { timeout: 6000, headers: { Referer: 'https://quote.eastmoney.com/' } }); if (j?.data) return j.data; } catch (e) {}
      await new Promise((r) => setTimeout(r, 400));
    }
    return null;
  }
  const path = u.pathname + u.search;
  // 熔断：EM 全镜像连续失败后，60s 内直接放弃（让上层走腾讯兜底），否则每次 briefing 要白等 4 域名 × 2 遍 ≈ 4s
  if (emBreakUntil > Date.now()) return null;
  const span = EM_HOSTS.length * Math.max(1, tries); // tries = 完整轮完镜像域名的遍数
  for (let i = 0; i < span; i++) {
    const host = EM_HOSTS[(emHostIdx + i) % EM_HOSTS.length];
    try {
      const j = await fetchJSON(`https://${host}${path}`, { timeout: 6000, headers: { Referer: 'https://quote.eastmoney.com/' } });
      if (j?.data) { emHostIdx = (emHostIdx + i) % EM_HOSTS.length; emFails = 0; return j.data; }
    } catch (e) { /* 换下一个镜像 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (++emFails >= 2) emBreakUntil = Date.now() + 60e3;
  return null;
}
// 板块榜。byFlow=true 按主力净额排序、asc=true 升序（取净流出最大的方向必须升序，降序的尾部是「涨幅/资金榜外」的样本，会失真）
// 腾讯板块榜：东财 clist 间歇性被限流（socket hang up）时的兜底源。
// sort_type=priceRatio 按涨跌幅排、=mainIn 按主力净额排；direct=down 从大到小。
// 字段单位：zdf 百分数、zljlr/zljlr_d5/zljlr_d20 万元、lzg 是领涨股。
// 安全数值转换：'' / null / 非数字 → null；div 用于单位换算（万元→亿传 1e4）
function num(v, div) {
  const n = typeof v === 'number' ? v : parseFloat(v);
  if (!isFinite(n)) return null;
  return +( (div ? n / div : n) ).toFixed(2);
}

// 同一 (板块类型, 排序字段) 只翻一次全量页，升降序都在本地排 —— 概念榜 ~811 个要 5 页，
// 原来 asc=true 每次都要重新翻完 5 页（实测 4.1s），briefing 里降序+升序各调一次 = 7.4s 白等。
const TX_RANK = 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank';
const txMemo = new Map();                 // `${board}|${sort}` -> {at, rows}
const TX_MEMO_TTL = 60e3;
async function txSectors(type = 'industry', sort = 'priceRatio', count = 60, asc = false) {
  const board = type === 'concept' ? 'gn' : 'hy';
  const key = `${board}|${sort}`;
  const hit = txMemo.get(key);
  let rows = hit && Date.now() - hit.at < TX_MEMO_TTL ? hit.rows : null;
  if (!rows) {
    // 注意：direct=up 实测返回的是乱序冷门小概念（不是「流出最多」），所以一律 direct=down 翻页取全量再本地排序。
    // 单页上限实测 200（300 起返回空）；概念板块共 ~811 个 → 5 页。
    const PAGE = 200;
    rows = [];
    let total = null;
    for (let offset = 0; total == null || offset < total; offset += PAGE) {
      const u = `${TX_RANK}?board_type=${board}&sort_type=${sort}&direct=down&offset=${offset}&count=${PAGE}`;
      const j = await fetchJSON(u, { timeout: 7000 }).catch(() => null);
      const list = j?.data?.rank_list;
      if (!Array.isArray(list) || !list.length) break;
      if (total == null) total = Number(j.data.total) || list.length;
      for (const r of list) {
        rows.push({
          code: r.code, name: r.name,
          pct: num(r.zdf),
          main_net: num(r.zljlr, 1e4),          // 万元 → 亿
          main_net_5d: num(r.zljlr_d5, 1e4),
          main_net_20d: num(r.zljlr_d20, 1e4),
          leader: r.lzg ? { name: r.lzg.name, pct: num(r.lzg.zdf) } : null,
          up_down: r.zgb || null,               // "135/137" 板块内涨/总数
          source: 'tencent',
        });
      }
    }
    rows = rows.filter((r) => r.name && r.pct != null);
    if (rows.length) txMemo.set(key, { at: Date.now(), rows });
  }
  if (!rows || !rows.length) return null;
  const out = rows.slice();
  if (asc) {
    const field = sort === 'mainIn' ? 'main_net' : 'pct';
    return out.filter((r) => r[field] != null).sort((a, b) => a[field] - b[field]).slice(0, count);
  }
  return out.slice(0, count);
}

async function sectors(type = 'industry', top = 20, byFlow = false, asc = false) {
  const t = type === 'concept' ? '3' : '2';
  return cached(`s:${type}:${top}:${byFlow ? 'flow' : 'pct'}:${asc ? 'asc' : 'desc'}`, 60e3, async () => {
    const d = await emJSON(`https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=${top}&po=${asc ? 0 : 1}&np=1&fltt=2&invt=2&fid=${byFlow ? 'f62' : 'f3'}&fs=m:90+t:${t}&fields=f3,f12,f14,f62,f128,f136`);
    if (d?.diff) {
      return d.diff.map((r) => ({
        code: r.f12, name: r.f14, pct: typeof r.f3 === 'number' ? r.f3 : null,
        main_net: typeof r.f62 === 'number' ? +(r.f62 / 1e8).toFixed(2) : null,
        leader: r.f128 ? { name: r.f128, pct: typeof r.f136 === 'number' ? r.f136 : null } : null,
        source: 'eastmoney',
      })).filter((r) => r.pct != null);
    }
    // 东财挂了 → 腾讯板块榜兜底（字段更全：当日/5日/20日主力净额）
    const tx = await txSectors(type, byFlow ? 'mainIn' : 'priceRatio', Math.max(top, 60), asc);
    if (tx) return tx;
    return null;
  });
}
async function flow(code, days = 10) {
  const secid = (code.startsWith('sh') ? '1.' : '0.') + code.slice(2);
  return cached(`f:${code}`, 300e3, async () => {
    const d = await emJSON(`https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=${days}&klt=101&secid=${secid}&secid=${secid}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55&end=20500101`);
    if (d?.klines) {
      return d.klines.map((s) => {
        const p = s.split(',');
        return { date: p[0], main: +(p[1] / 1e8).toFixed(3), elg: +(p[2] / 1e8).toFixed(3), big: +(p[3] / 1e8).toFixed(3), mid: +(p[4] / 1e8).toFixed(3), small: +(p[5] / 1e8).toFixed(3), source: 'eastmoney' };
      });
    }
    // 东财 fflow 挂了 → 新浪逐日资金流历史（MoneyFlow.ssl_qsfx_zjlrqs，实测可用）
    return await sinaFlow(code, days);
  });
}

// 新浪逐日资金流：口径与东财不同 —— netamount 是「当日全单净流入」，r0_net 是「超大单净流入」。
// 为让上层字段一致：main 用 netamount、elg 用 r0_net，并显式带 source/caliber，前端必须标注口径。
async function sinaFlow(code, days = 10) {
  const u = `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs?page=1&num=${days}&sort=opendate&asc=0&daima=${code}`;
  const raw = await fetchText(u, { timeout: 7000, headers: { Referer: 'https://finance.sina.com.cn/' } }).catch(() => null);
  if (!raw) return null;
  let arr;
  try { arr = JSON.parse(raw); } catch (e) { return null; }
  if (!Array.isArray(arr) || !arr.length) return null;
  return arr.slice().reverse().map((r) => ({
    date: r.opendate,
    main: +(parseFloat(r.netamount) / 1e8).toFixed(3),
    elg: r.r0_net != null ? +(parseFloat(r.r0_net) / 1e8).toFixed(3) : null,
    big: null, mid: null, small: null,
    pct: r.changeratio != null ? +(parseFloat(r.changeratio) * 100).toFixed(2) : null,
    turnover: r.turnover != null ? +(parseFloat(r.turnover) / 100).toFixed(2) : null, // 新浪 turnover 是「换手率×100」基点形式：411.555 → 4.12%，与腾讯 f[38] 对齐
    source: 'sina', caliber: 'netamount=全单净流入（东财 main=超大+大单）',
  }));
}
// 全市场主力净额（亿）。东财分钟级资金流 klines 每行是「当日累计」，所以取最后一行即全天累计值；
// 这是官方「沪深两市资金流向」口径。拿不到则退回全行业 f62 加总（100 个行业），最后退回涨幅榜 top60。
async function marketMainNet() {
  try {
    const d = await emJSON('https://push2.eastmoney.com/api/qt/stock/fflow/kline/get?lmt=0&klt=1&secid=1.000001&secid2=0.399001&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56', 2);
    const kl = d && (d.klines || (d.data && d.data.klines));
    if (kl && kl.length) {
      const p = kl[kl.length - 1].split(',');
      const v = parseFloat(p[1]);
      if (!isNaN(v)) return { v: +(v / 1e8).toFixed(1), src: 'eastmoney_fflow_min_cum', detail: { elg: +((parseFloat(p[2]) || 0) / 1e8).toFixed(1), big: +((parseFloat(p[3]) || 0) / 1e8).toFixed(1), mid: +((parseFloat(p[4]) || 0) / 1e8).toFixed(1), small: +((parseFloat(p[5]) || 0) / 1e8).toFixed(1) } };
    }
  } catch (e) { /* 降级 */ }
  try {
    const all = await sectors('industry', 100, false);
    // 腾讯一级行业只有 31 条（东财有 100+），所以判「是否取全」要按源区分：腾讯源 length 达上限即视为全量
    const full = all && all.length >= 50 && all[0].source !== 'tencent';
    const txFull = all && all[0] && all[0].source === 'tencent' && all.length >= 28;
    if (full || txFull) return { v: +all.reduce((a, r) => a + (r.main_net || 0), 0).toFixed(1), src: txFull ? 'tencent_industry_sum_all31' : 'industry_sum100', detail: null };
  } catch (e) { /* 降级 */ }
  const top = await sectors('industry', 60, false).catch(() => null);
  if (top) return { v: +top.reduce((a, r) => a + (r.main_net || 0), 0).toFixed(1), src: 'industry_top60_by_pct', detail: null };
  return { v: null, src: 'unavailable', detail: null };
}

// 全市场宽度：涨跌家数（东财指数快照 f104 上涨家数 / f105 下跌家数 / f106 平盘，沪深两大盘相加 = 全 A 口径）
async function marketWidth() {
  return cached('w:all', 30e3, async () => {
    const d = await emJSON('https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=1.000001,0.399001,0.399006,1.000300,1.000688&fields=f2,f3,f6,f12,f14,f104,f105,f106', 2);
    const s = await sectors('industry', 60);
    const mn = await marketMainNet();
    const main_net = mn.v;
    let up = null, down = null, flat = null, width_src = 'eastmoney_index_f104_f105';
    if (d && d.diff) {
      const sh = d.diff.find((r) => r.f12 === '000001'), sz = d.diff.find((r) => r.f12 === '399001');
      if (sh && sz && sh.f104 != null && sz.f104 != null) {
        up = sh.f104 + sz.f104; down = sh.f105 + sz.f105; flat = (sh.f106 || 0) + (sz.f106 || 0);
      }
    }
    // 东财指数快照挂了 → 用腾讯行业板块的 zgb（板块内「上涨家数/总数」）跨 31 个一级行业求和。
    // 实测 12-08：腾讯求和 上涨 4881 / 总数 5222，东财真实口径 4950 涨 / 312 跌 / 36 平 —— 量级一致。
    // 该口径拿不到平盘数，把平盘并入下跌（5222-4881=341 ≈ 312+36=348），并显式标注 width_src，不假装是东财口径。
    let indices = d && d.diff
      ? d.diff.map((r) => ({ code: r.f12, name: r.f14, pct: r.f3, amount: r.f6 ? +(r.f6 / 1e8).toFixed(0) : null }))
      : null;
    if (up == null || !indices || !indices.length) {
      const txAll = await txSectors('industry', 'priceRatio', 1000, false).catch(() => null);
      if (up == null && txAll) {
        let u = 0, t = 0;
        txAll.forEach((r) => {
          if (typeof r.up_down !== 'string') return;
          const m = r.up_down.match(/^(\d+)\/(\d+)$/);
          if (!m) return;
          u += +m[1]; t += +m[2];
        });
        if (t > 0) {
          up = u; down = t - u; flat = 0;
          width_src = 'tencent_industry_zgb_sum（平盘并入下跌）';
        }
      }
      // 指数快照兜底：腾讯实时（quote 已带 pct/amount，单位亿）
      if (!indices || !indices.length) {
        const qs = await quote(['sh000001', 'sz399001', 'sz399006', 'sh000300', 'sh000688']).catch(() => []);
        if (qs && qs.length) {
          indices = qs.map((r) => ({
            code: String(r.code || '').replace(/^(sh|sz)/, ''), name: r.name, pct: r.pct,
            amount: r.amount != null ? Math.round(r.amount) : null
          }));
        }
      }
    }
    // 涨跌分布直方（东财 11 档：-11~11，绝对值=|涨幅|档位，10/11=涨停跌停）
    let dist = null;
    try {
      const fb = await fetchJSON('https://push2ex.eastmoney.com/getTopicZDFenBu?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt');
      if (fb && fb.data && fb.data.fenbu) {
        const m = {};
        for (const row of fb.data.fenbu) for (const k of Object.keys(row)) m[k] = row[k];
        dist = {
          limit_up: (m['10'] || 0) + (m['11'] || 0), limit_down: (m['-10'] || 0) + (m['-11'] || 0),
          buckets: [
            { label: '涨停', v: (m['11'] || 0) + (m['10'] || 0) }, { label: '7~10%', v: (m['9'] || 0) + (m['8'] || 0) + (m['7'] || 0) },
            { label: '4~7%', v: (m['6'] || 0) + (m['5'] || 0) + (m['4'] || 0) }, { label: '1~4%', v: (m['3'] || 0) + (m['2'] || 0) + (m['1'] || 0) },
            { label: '平盘', v: m['0'] || 0 },
            { label: '-1~-4%', v: (m['-1'] || 0) + (m['-2'] || 0) + (m['-3'] || 0) }, { label: '-4~-7%', v: (m['-4'] || 0) + (m['-5'] || 0) + (m['-6'] || 0) },
            { label: '-7~-10%', v: (m['-7'] || 0) + (m['-8'] || 0) + (m['-9'] || 0) }, { label: '跌停', v: (m['-11'] || 0) + (m['-10'] || 0) },
          ],
          _m: m,
        };
      }
    } catch (e) { /* 分布接口挂掉不影响主宽度 */ }
    // 涨停池 / 炸板池：真实涨停数、炸板数、炸板率、连板梯队
    let zt = null, zb = null, ladder = null, concentration = null, zt_amount = null;
    try {
      const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
      const [zp, bp] = await Promise.all([
        fetchJSON('https://push2ex.eastmoney.com/getTopicZTPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=fbt%3Aasc&date=' + day).catch(() => null),
        fetchJSON('https://push2ex.eastmoney.com/getTopicZBPool?ut=7eea3edcaed734bea9cbfc24409ed989&dpt=wz.ztzt&Pageindex=0&pagesize=200&sort=fbt%3Aasc&date=' + day).catch(() => null),
      ]);
      const zpool = (zp && zp.data && zp.data.pool) || null;
      const bpool = (bp && bp.data && bp.data.pool) || null;
      if (zpool) {
        zt = zpool.length;
        zt_amount = +(zpool.reduce((a, r) => a + (r.amount || 0), 0) / 1e8).toFixed(1);
        const cnt = {};
        for (const r of zpool) { const k = r.lbc || 1; cnt[k] = (cnt[k] || 0) + 1; }
        concentration = Math.max(...zpool.map((r) => r.lbc || 1));
        ladder = Object.keys(cnt).filter((k) => +k >= 2).sort((a, b) => b - a)
          .map((k) => k + '板 ' + cnt[k] + '家').join(' · ') || '全部首板 ' + zt + ' 家';
      }
      if (bpool) zb = bpool.length;
    } catch (e) { /* 池子接口挂掉则不给梯队 */ }
    const blown_rate = (zt != null && zb != null && zt + zb > 0) ? +(zb / (zt + zb) * 100).toFixed(1) : null;
    // 两市成交额（亿）= 上证 + 深成；环比与「连续破万亿」用日 K 真实成交额算，不硬编码
    let amount = null, amount_prev = null, amount_chg_pct = null, days_over_1w = null;
    if (d && d.diff) {
      const sh = d.diff.find((r) => r.f12 === '000001'), sz = d.diff.find((r) => r.f12 === '399001');
      if (sh && sz && sh.f6 != null && sz.f6 != null) amount = +((sh.f6 + sz.f6) / 1e8).toFixed(0);
    }
    try {
      const [ksh, ksz] = await Promise.all([kline('sh000001', 12).catch(() => null), kline('sz399001', 12).catch(() => null)]);
      if (ksh && ksz) {
        const n = Math.min(ksh.length, ksz.length);
        const hist = [];
        for (let i = 0; i < n; i++) {
          const a = ksh[ksh.length - n + i], b = ksz[ksz.length - n + i];
          if (a.date !== b.date || a.amount_wan == null || b.amount_wan == null) continue;
          hist.push({ date: a.date, yi: +((a.amount_wan + b.amount_wan) / 1e4).toFixed(0) }); // 万元→亿元
        }
        const last = hist[hist.length - 1];
        const prev = hist[hist.length - 2];
        if (prev) {
          amount_prev = prev.yi;
          amount_chg_pct = +((last.yi / prev.yi - 1) * 100).toFixed(1);
        }
        let c = 0;
        for (let i = hist.length - 1; i >= 0; i--) { if (hist[i].yi >= 10000) c++; else break; }
        days_over_1w = c;
        // 日 K 收盘后才有当日值，盘中以实时 f6 为准，缺 f6 时才回退日 K
        if (amount == null) amount = last ? last.yi : null;
      }
    } catch (e) { /* 日 K 挂掉不影响主宽度 */ }
    // 涨跌中位数：用 11 档分布找累计 50% 落点档位，线性插值（真实分布，非硬编码）
    let median_pct = null;
    if (dist) {
      const order = [[-11, -10.5, -9.5], [-10, -10, -9], [-9, -9, -8], [-8, -8, -7], [-7, -7, -6], [-6, -6, -5], [-5, -5, -4], [-4, -4, -3], [-3, -3, -2], [-2, -2, -1], [-1, -1, 0], [0, 0, 0], [1, 0, 1], [2, 1, 2], [3, 2, 3], [4, 3, 4], [5, 4, 5], [6, 5, 6], [7, 6, 7], [8, 7, 8], [9, 8, 9], [10, 9, 10], [11, 10, 10.5]];
      let tot = 0; for (const k of Object.keys(dist._m || {})) tot += dist._m[k];
      if (tot > 0 && dist._m) {
        let acc = 0;
        for (const [key, lo, hi] of order) {
          const c = dist._m[String(key)] || 0; acc += c;
          if (acc >= tot / 2) { median_pct = +((lo + hi) / 2).toFixed(2); break; }
        }
      }
    }
    return {
      // ---- 契约字段（docs/API.md §市场）：扁平，前端直接读 ----
      up, down, flat, amount, median_pct,
      amount_prev, amount_chg_pct, days_over_1w,
      limit_up: zt, limit_down: dist ? dist.limit_down : null, blown: zb, blown_rate,
      main_net, main_net_src: mn.src, main_net_detail: mn.detail,
      source: s ? 'eastmoney' : 'partial',
      width_src,
      // ---- 扩展字段（分布直方/梯队/指数快照），前端按需取用 ----
      indices,
      breadth: up == null ? null : { up, down, flat, total: up + down + flat },
      dist: dist ? dist.buckets : null, ladder, concentration, zt_amount,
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
    let up60 = 0, down60 = 0, flat60 = 0, limitUp = 0, limitDown = 0;
    for (const q of pool) {
      if (q.pct == null) continue;
      if (q.pct > 0.001) up60++; else if (q.pct < -0.001) down60++; else flat60++;
      if (q.limit_up != null && q.price >= q.limit_up - 0.001) limitUp++;
      if (q.limit_down != null && q.price <= q.limit_down + 0.001) limitDown++;
    }
    const w = await marketWidth();
    const net = w?.main_net ?? (s ? +s.reduce((a, r) => a + (r.main_net || 0), 0).toFixed(1) : 0);
    // 优先用东财全市场真实涨跌家数（f104/f105），拿不到才退回 60 只代表性样本
    const real = w && w.breadth ? w.breadth : null;
    const up = real ? real.up : up60, down = real ? real.down : down60, flat = real ? real.flat : flat60;
    limitUp = w && w.limit_up != null ? w.limit_up : limitUp;
    limitDown = w && w.limit_down != null ? w.limit_down : limitDown;
    const breadth_src = real ? 'eastmoney_all' : 'sample60';
    const scored = up + down > 0 ? (up / (up + down)) * 100 : 50;
    // 涨跌比 55% + 主力净额(截 ±25) + 涨停-跌停(截 ±15，全市场口径下家数可达几十，必须截断)
    let score = 0.55 * scored + Math.max(-25, Math.min(25, net * 0.04)) + Math.max(-15, Math.min(15, (limitUp - limitDown) * 0.6));
    score = Math.round(Math.max(0, Math.min(100, score)));
    const label = score < 20 ? '极冷' : score < 35 ? '冰点' : score < 55 ? '中性' : score < 75 ? '偏热' : '过热';
    const alerts = [];
    if (net < -300) alerts.push({ type: '主力净流出', text: `全市场主力净流出 ${Math.abs(net).toFixed(1)} 亿，大单撤离、中小单被动承接。` });
    else if (net > 300) alerts.push({ type: '主力净流入', text: `全市场主力净流入 ${net.toFixed(1)} 亿，资金承接意愿强。` });
    if (w && w.blown_rate != null && w.blown_rate >= 30) alerts.push({ type: '炸板率偏高', text: `炸板率 ${w.blown_rate}%，高于 30% 警戒线，追高与打板的容错率明显下降。` });
    if (w && w.limit_down != null && w.limit_down >= 10) alerts.push({ type: '跌停扩散', text: `跌停 ${w.limit_down} 家，负反馈集中在高位补跌方向。` });
    if (score < 35) alerts.push({ type: '情绪冰点', text: '情绪冰点，接力承压，注意控仓，反弹先看量能是否恢复。' });
    if (score > 75) alerts.push({ type: '情绪偏热', text: '情绪偏热，追高需防兑现，优先看未封板健康换手标的。' });
    if (!alerts.length) alerts.push({ type: '结构均衡', text: `涨跌 ${up}/${down}、炸板率 ${w && w.blown_rate != null ? w.blown_rate + '%' : '—'}，情绪 ${label}，暂无极端信号。` });
    // 情绪分历史：按交易日存盘，delta_prev = 今日 - 上一交易日（真实差分，不再写死 0）
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    let delta_prev = null, prev_date = null;
    try {
      const hist = loadHist();
      const keys = Object.keys(hist).filter((k) => k < today).sort();
      if (keys.length) { prev_date = keys[keys.length - 1]; delta_prev = +(score - hist[prev_date].score).toFixed(0); }
      hist[today] = { score, label, at: new Date().toISOString() };
      saveHist(hist);
    } catch (e) { /* 历史文件坏了不影响主流程 */ }
    // 日内快照差分：与本轮之前最近一次采样比（真实边际变化，供前端「较 HH:MM 快照」行）
    let snap = null;
    try {
      const prev = cache.mem['sent:snap'];
      const cur = { at: new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16), score, main_net: net, blown_rate: w ? w.blown_rate : null };
      if (prev && prev.v && prev.v.at !== cur.at) {
        const p = prev.v;
        snap = {
          at: p.at,
          d_score: +(cur.score - p.score).toFixed(0),
          d_net: p.main_net != null && cur.main_net != null ? +(cur.main_net - p.main_net).toFixed(1) : null,
          d_blown: p.blown_rate != null && cur.blown_rate != null ? +(cur.blown_rate - p.blown_rate).toFixed(1) : null,
        };
      }
      cache.mem['sent:snap'] = { t: Date.now(), v: cur }; // 不写盘：只在同一次服务运行内比
    } catch (e) { /* 忽略 */ }
    return {
      score, label, delta_prev, prev_date, snap, alerts,
      breadth: { up, down, flat, sample: up + down + flat, limit_up: limitUp, limit_down: limitDown, src: breadth_src },
      main_net: net,
      ladder: (w && w.ladder) || '—', concentration: (w && w.concentration) || null,
      blown: (w && w.blown) || null, blown_rate: (w && w.blown_rate) || null, amount: (w && w.amount) || null,
    };
  });
}

// 概念榜里混着大量「风格/指数/事件」标签（融资融券、MSCI中国、昨日连板…），它们不是可交易的产业方向，
// 做「主线/资金集中」判断时先排除，否则定稿会写成「今日主力净流入居前的概念为融资融券」这种没意义的话。
const STYLE_CONCEPT = /(融资融券|转融券|基金减仓|基金重仓|机构重仓|社保重仓|QFII|MSCI|富时|标普|沪股通|深股通|昨日|连板|题材股|举牌|近期新高|历史新高|新低|破净|高送转|预盈|预亏|业绩预|年报|季报|增持|减持|送转|百元股|低价股|微盘|次新股|壳资源|同花顺|缠论|回购计划|增持计划|中报|年报预|业绩|分红|股权激励|定增|解禁|股权分散|跨境支付|贬值受益|TMT|同股同权|科创企业|政府控股|大盘股|中盘股|小盘股|茅指数|核心资产|白马股|红利|证金持股|银行概念|券商概念|保险概念|信托概念|期货概念|汇金持股|超级品牌|消费精选|精选组合|高价股|低价股|ST股|摘帽)/;
function tradableConcepts(list) { return (list || []).filter((r) => r.name && !STYLE_CONCEPT.test(r.name)); }
// 行业榜里 银行 / 银行Ⅱ / 银行Ⅲ 是同一事物的三级重复，去掉罗马数字后缀后只保留第一条
// 行业榜里 银行 / 银行Ⅱ / 银行Ⅲ 是同一事物的多级重复。按去罗马后缀的基名分组，优先保留名字最干净（最短）的那条
function dedupIndustries(list) {
  const byBase = new Map();
  for (const r of (list || [])) {
    const base = String(r.name || '').replace(/[\u2160-\u2164IVX]+$/, '');
    const cur = byBase.get(base);
    if (!cur || String(r.name).length < String(cur.name).length) byBase.set(base, r);
  }
  return [...byBase.values()];
}

// ---------- 收盘定稿 · 规则引擎（全部由真实数据推导，缺数据就少写一条，不编造） ----------
// 板块逐日主力资金：secid 前缀 90 = 东财板块，复用 fflow/daykline
async function sectorFlow(code, days = 6) {
  return cached('sf:' + code, 600e3, async () => {
    const d = await emJSON(`https://push2his.eastmoney.com/api/qt/stock/fflow/daykline/get?lmt=${days}&klt=101&secid=90.${code}&secid=90.${code}&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55&end=20500101`);
    if (!d?.klines) return null;
    return d.klines.map((s) => { const p = s.split(','); return { date: p[0], main: +(p[1] / 1e8).toFixed(2) }; });
  });
}
async function briefing() {
  const [s, w] = await Promise.all([sentiment(), marketWidth()]);
  const [byFlow, weakConcept, weakInd] = await Promise.all([
    sectors('concept', 80, true).catch(() => null),
    sectors('concept', 30, true, true).catch(() => null),
    sectors('industry', 20, true, true).catch(() => null),
  ]);
  const concepts = tradableConcepts(byFlow);
  const inds = dedupIndustries(weakInd);
  const idx = w.indices || [];
  const g = (c) => idx.find((r) => r.code === c);
  const sh = g('000001'), cyb = g('399006');
  const out = [];
  // 1 盘面定调：指数涨跌 + 量能环比
  if (sh || cyb) {
    const volTxt = w.amount_chg_pct == null ? '' : (w.amount_chg_pct >= 0 ? `两市成交 ${w.amount} 亿、较上日 ${w.amount_chg_pct > 0 ? '+' : ''}${w.amount_chg_pct}%` : `两市成交 ${w.amount} 亿、较上日 ${w.amount_chg_pct}%`);
    const over = w.days_over_1w != null && w.days_over_1w > 0 ? `，连续 ${w.days_over_1w} 日破万亿` : '';
    out.push({ k: '盘面定调', t: `${sh ? `上证 ${sh.pct > 0 ? '涨' : '跌'} ${Math.abs(sh.pct)}%` : ''}${cyb ? `、创业板 ${cyb.pct > 0 ? '涨' : '跌'} ${Math.abs(cyb.pct)}%` : ''}；${w.up > w.down ? '结构占优、赚钱效应扩散' : w.up < w.down ? '指数收跌、亏钱效应主导' : '指数胶着'}。${volTxt}${over}。` });
  }
  // 2 资金面：主力净额 + 情绪
  if (w.main_net != null) {
    out.push({ k: '资金面', t: `全市场主力净${w.main_net >= 0 ? '流入' : '流出'} ${Math.abs(w.main_net).toFixed(1)} 亿，上涨 ${w.up} 家 / 下跌 ${w.down} 家（涨停 ${w.limit_up ?? '—'}、跌停 ${w.limit_down ?? '—'}、炸板率 ${w.blown_rate != null ? w.blown_rate + '%' : '—'}），情绪 ${s.label} ${s.score} 分。` });
  }
  // 3 持续主线：按主力净流入排序取前 12（不是按涨幅——涨幅榜前列多是迷你概念，量级没意义）。
  // 判定口径按数据源分别处理，两个口径都写清楚，不含糊：
  //   腾讯源：当日 / 近5日 / 近20日 三档主力净额同为正 = 持续（多窗口一致，比逐日连板更稳）
  //   东财源：逐日资金流连续 ≥3 日为正 = 持续
  const cands = concepts.filter((r) => r.main_net != null).slice().sort((a, b) => b.main_net - a.main_net).filter((r) => r.main_net > 0).slice(0, 12);
  const persist = [];
  const txCands = cands.filter((c) => c.source === 'tencent' && c.main_net_5d != null);
  txCands.forEach((c) => {
    if (c.main_net_5d > 0 && c.main_net_20d > 0) persist.push({ name: c.name, run: 3, mag: c.main_net, win: `当日 +${c.main_net} 亿 / 近5日 +${c.main_net_5d} 亿 / 近20日 +${c.main_net_20d} 亿`, leader: c.leader ? `${c.leader.name} ${c.leader.pct > 0 ? '+' : ''}${c.leader.pct}%` : null });
  });
  const emCands = cands.filter((c) => c.source !== 'tencent');
  const flows = await Promise.all(emCands.map((c) => sectorFlow(c.code).catch(() => null)));
  emCands.forEach((c, ci) => {
    const f = flows[ci];
    if (!f || f.length < 3) return;
    let run = 0;
    for (let i = f.length - 1; i >= 0; i--) { if (f[i].main > 0) run++; else break; }
    if (run >= 3) persist.push({ name: c.name, run, mag: c.main_net, win: `连续 ${run} 日净流入、近5日累计 ${+f.slice(-5).reduce((a, r) => a + r.main, 0).toFixed(1)} 亿`, leader: c.leader ? `${c.leader.name} ${c.leader.pct > 0 ? '+' : ''}${c.leader.pct}%` : null });
  });
  persist.sort((a, b) => b.run - a.run || (b.mag || 0) - (a.mag || 0));
  if (persist.length) {
    out.push({ k: '持续主线', t: persist.slice(0, 3).map((p) => `「${p.name}」${p.win}${p.leader ? `，龙头 ${p.leader}` : ''}`).join('；') + '。' });
  } else if (!cands.length) {
    out.push({ k: '板块资金', t: '东财与腾讯板块资金接口当前均不可用，本轮不给出主线/方向判断（不编造）。' });
  } else {
    out.push({ k: '资金集中方向', t: `今日主力净流入居前的概念为 ${cands.slice(0, 3).map((c) => `「${c.name}」+${c.main_net} 亿`).join('、')}，但近 5 日 / 近 20 日窗口未同时为正，不构成持续主线，只作当日资金集中方向看待。` });
  }
  // 4 承压回避：主力净流出最大的概念/行业（升序取头部 = 真·流出最多）
  const weak = tradableConcepts(weakConcept).filter((r) => r.main_net != null && r.main_net < 0).slice(0, 3);
  if (weak.length || inds.length) {
    out.push({ k: '承压回避', t: [...inds.filter((r) => r.main_net != null && r.main_net < 0).slice(0, 2).map((r) => `行业「${r.name}」${r.pct}%、主力 ${r.main_net} 亿`), ...weak.map((r) => `概念「${r.name}」${r.pct}%、主力 ${r.main_net} 亿`)].join('；') + '。' });
  }
  // 5 日内边际：与本轮上一次快照比（真实差分）
  if (s.snap) {
    const bits = [];
    if (s.snap.d_score) bits.push(`情绪${s.snap.d_score > 0 ? '升温' : '降温'} ${Math.abs(s.snap.d_score)} 分`);
    if (s.snap.d_net) bits.push(`主力净流${s.snap.d_net > 0 ? '改善' : '扩大'} ${Math.abs(s.snap.d_net)} 亿`);
    if (s.snap.d_blown) bits.push(`炸板率${s.snap.d_blown > 0 ? '上升' : '回落'} ${Math.abs(s.snap.d_blown)} pct`);
    if (bits.length) out.push({ k: '日内边际', t: `较 ${s.snap.at} 快照：${bits.join('，')}。` });
  }
  if (!out.length) out.push({ k: '数据状态', t: '行情与板块资金接口当前不可用，未生成定稿（不编造数据）。' });
  const src = [byFlow && byFlow[0] && byFlow[0].source, w.main_net_src].filter(Boolean).join('/');
  return { score: s.score, label: s.label, alerts: s.alerts, bullets: out, at: new Date(Date.now() + 8 * 3600e3).toISOString().slice(11, 16), source: 'rule-engine', data_src: src || 'rule-engine' };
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

// ---------- 宏观罗盘（多源，显式声明缺口） ----------
// 免费源现实（12-08 逐个实测）：
//   腾讯 hf_ 系列 = 逗号分隔（不是 ~ 分隔）：0现价 1涨跌% 6时间 13名称
//   新浪 hf_ 系列 = 逗号分隔：0现价 1涨跌额(常为空) 6时间 7昨收 13名称 → 空时用 (0-7)/7 自算
//   新浪 int_* 只有日经/恒存有值，KOSPI/DAX/FTSE/CAC40 返回空串
//   美元指数：腾讯 hf_DXY / 新浪 hf_DX / usDXY 全空 → 无免费源，必须进 gaps 不能编造
const SINA_LIST = 'https://hq.sinajs.cn/list=';

function sinaText(codes) {
  return fetchText(SINA_LIST + codes, { gbk: true, headers: { Referer: 'https://finance.sina.com.cn/' } });
}

// 解析 `var hq_str_xxx="a,b,c";` 形式的行
function sinaRows(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(/hq_str_(\w+)="(.*)"/);
    if (m && m[2]) out[m[1]] = m[2].split(',');
  }
  return out;
}

// 腾讯 hf_ 行（v_hf_GC="3810.28,0.59,...,23:06:22,...,纽约黄金"）
function txHfRows(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(/v_(\w+)="(.*)"/);
    if (m && m[2]) out[m[1]] = m[2].split(',');
  }
  return out;
}

async function macro() {
  return cached('macro', 20e3, async () => {
    const [txRaw, sinaRaw] = await Promise.all([
      fetchText('http://qt.gtimg.cn/q=hf_GC,hf_XAU,hf_SI,hf_OIL,usDJI,usIXIC,usINX,usNDX,hkHSI', { gbk: true }).catch(() => ''),
      sinaText('hf_CHA50CFD,hf_NQ,hf_ES,fx_susdcnh,SGE_AUTD,gds_AUTD,int_nikkei').catch(() => ''),
    ]);
    const tx = txHfRows(txRaw), sn = sinaRows(sinaRaw);

    // 卡片区：8 张，缺的进 gaps
    const cards = [];
    const gaps = [];
    const push = (key, name, unit, value, pct, time, source) => {
      if (value == null || isNaN(value)) { gaps.push(name); return; }
      cards.push({ key, name, unit, value: +Number(value).toFixed(2), pct: pct == null || isNaN(pct) ? null : +Number(pct).toFixed(2), time: time || '', source });
    };
    const gc = tx.hf_GC, xau = tx.hf_XAU, si = tx.hf_SI, oil = tx.hf_OIL;
    push('gold_s', '伦敦金', '美元/盎司', xau && xau[0], xau && xau[1], xau && xau[6], '腾讯');
    push('gold_l', '纽约黄金', '美元/盎司', gc && gc[0], gc && gc[1], gc && gc[6], '腾讯');
    push('silver', '纽约银', '美元/盎司', si && si[0], si && si[1], si && si[6], '腾讯');
    push('brent', '布伦特原油', '美元/桶', oil && oil[0], oil && oil[1], oil && oil[6], '腾讯');
    const a50 = sn.hf_CHA50CFD, nq = sn.hf_NQ, es = sn.hf_ES;
    const snPct = (f) => { if (!f) return null; const d = parseFloat(f[1]); if (!isNaN(d) && f[1] !== '') return d; const last = parseFloat(f[0]), prev = parseFloat(f[7]); return (last && prev) ? (last - prev) / prev * 100 : null; };
    push('a50', '富时A50期货', '点', a50 && a50[0], snPct(a50), a50 && a50[6], '新浪');
    push('nq', '纳斯达克100期货', '点', nq && nq[0], snPct(nq), nq && nq[6], '新浪');
    push('es', '标普500期货', '点', es && es[0], snPct(es), es && es[6], '新浪');
    const cnh = sn.fx_susdcnh;
    push('cnh', '离岸人民币', '元', cnh && cnh[1], cnh && cnh[10], cnh && cnh[0], '新浪');
    // 上金所 Au(T+D)：SGE_AUTD 带涨跌幅字符串（f[17]='0.15%'），gds_AUTD 的涨跌额字段常为 0
    const autd = sn.SGE_AUTD || sn.gds_AUTD;
    const autdPct = sn.SGE_AUTD ? parseFloat(sn.SGE_AUTD[17]) : (autd ? parseFloat(autd[1]) : null);
    push('autd', '上金所 Au(T+D)', '元/克', autd ? parseFloat(sn.SGE_AUTD ? sn.SGE_AUTD[3] : autd[0]) : null,
      isNaN(autdPct) ? null : autdPct,
      autd ? String(sn.SGE_AUTD ? sn.SGE_AUTD[16] : autd[6]).slice(-8) : '', '新浪');
    push('dxy', '美元指数', '点', null, null, null, '');   // 无免费源：显式进 gaps

    // 全球市场条：美股/日经/恒生/A股
    const global = [];
    const gmap = { usDJI: ['道琼斯', 'US'], usIXIC: ['纳斯达克', 'US'], usINX: ['标普500', 'US'], usNDX: ['纳斯达克100', 'US'], hkHSI: ['恒生指数', 'HK'] };
    for (const line of String(txRaw || '').split('\n')) {
      const m = line.match(/v_(\w+)="(.*)"/); if (!m || !m[2] || !gmap[m[1]]) continue;
      const f = m[2].split('~');
      const meta = gmap[m[1]];
      global.push({ name: meta[0], value: +parseFloat(f[3]).toFixed(2), pct: +parseFloat(f[32]).toFixed(2), type: '指数', market: meta[1], closed: false });
    }
    const nk = sn.int_nikkei;
    if (nk) global.unshift({ name: '日经225', value: +parseFloat(nk[1]).toFixed(2), pct: +parseFloat(nk[3]).toFixed(2), type: '指数', market: 'JP', closed: false });
    for (const nm of ['韩国 KOSPI', '德国 DAX', '英国富时100', '法国 CAC40']) gaps.push(nm);   // 新浪 int_* 返回空串

    // 真实序列：两市成交额（替代已停披露的北向资金）+ 黄金ETF 518880（替代写死的金价）
    let series_amount = null, series_gold = null;
    try {
      const [sh, sz] = await Promise.all([kline('sh000001', 12), kline('sz399001', 12)]);
      const z = {};
      (sh || []).forEach((r) => { z[r.date] = (z[r.date] || 0) + (r.amount_wan || 0); });
      (sz || []).forEach((r) => { if (z[r.date] != null) z[r.date] += (r.amount_wan || 0); });
      const ks = Object.keys(z).sort().slice(-12);
      if (ks.length) series_amount = ks.map((d) => ({ date: d.slice(5), v: +(z[d] / 1e4).toFixed(0) }));
    } catch (e) { /* 留 null，前端显示空态 */ }
    try {
      const gd = await kline('sh518880', 20);
      if (gd && gd.length) series_gold = gd.map((r) => ({ date: r.date.slice(5), v: r.close }));
    } catch (e) { /* 同上 */ }

    return { cards, global, gaps, series_amount, series_gold };
  });
}

// ---------- 快讯（新浪 7x24） ----------
async function news(limit = 30) {
  return cached('news', 120e3, async () => {
    try {
      const j = await fetchJSON('https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=' + limit + '&r=' + Math.random());
      // 新浪 roll 没有 create_time，真实时间戳在 ctime/mtime（秒）；intime 是 "YYYY-MM-DD HH:MM:SS"
      return (j?.result?.data || []).map((r) => {
        let t = '';
        const ts = parseInt(r.ctime || r.mtime || '0', 10);
        if (ts > 1e8) { const d = new Date((ts + 8 * 3600) * 1000); t = d.toISOString().slice(11, 16); }
        else if (r.intime) t = String(r.intime).slice(11, 16);
        return { time: t, title: r.title, source: r.media_name || '财经快讯', url: r.url };
      });
    } catch (e) { return null; }
  });
}

// ── 早盘分时（腾讯 1 分钟线）───────────────────────────────
// 免费源拿不到 09:15-09:25 集合竞价逐笔，最早只到 09:30。
// 返回 [{t:'09:30', v:3639.5, ...}]，前端用它替代「竞价走势」并显式标注口径。
async function minuteSeries(code, from = '0930', to = '1000') {
  const url = `https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=${code}`;
  const txt = await fetchText(url, 'utf-8');
  if (!txt) return [];
  let j;
  try { j = JSON.parse(txt); } catch (e) { return []; }
  const d = j?.data?.[code]?.data;
  if (!d || !Array.isArray(d.data)) return [];
  const out = [];
  for (const row of d.data) {
    const mm = String(row).trim().split(/\s+/);
    if (mm.length < 2) continue;
    const t = mm[0];
    if (t < from || t > to) continue;
    const v = parseFloat(mm[1]);
    if (!isFinite(v)) continue;
    out.push({ t: t.slice(0, 2) + ':' + t.slice(2, 4), v });
  }
  return out;
}

module.exports = {
  minuteSeries, txSectors, sinaFlow, quote, kline, indicators, sectors, flow, sectorFlow, marketWidth, sentiment, briefing, calendar, macro, news, isTradingDay, cached, fetchText, fetchJSON, emJSON, tradableConcepts, dedupIndustries, marketMainNet };
