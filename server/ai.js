// ai.js — 可自配模型的 AI 咨询 + 工具调用 agent loop
// 两种模式：① tool_calling=true 走 OpenAI 兼容 function calling（最多 6 轮）
//           ② 默认「预取模式」：后端先替模型调用相关工具，把数据拼进上下文，单次调用。任何兼容端点都能用。
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const D = require('./datasrc');

const CFG_FILE = path.join(__dirname, '..', 'data', 'ai_config.json');
const DISCLAIMER = '以上内容为 AI 基于公开数据的自动化分析，仅供研究参考，不构成任何投资建议。';

function loadCfg() {
  try { return JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); }
  catch (e) {
    return { active: 'deepseek', profiles: [{ id: 'deepseek', label: 'DeepSeek', provider: 'openai-compat', base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: '', temperature: 0.4, tool_calling: false }] };
  }
}
function saveCfg(c) { fs.mkdirSync(path.dirname(CFG_FILE), { recursive: true }); fs.writeFileSync(CFG_FILE, JSON.stringify(c, null, 2)); }
function maskKey(k) { return k ? k.slice(0, 4) + '****' + k.slice(-4) : ''; }
function publicCfg(c) {
  return { active: c.active, profiles: c.profiles.map((p) => { const q = { ...p }; delete q.api_key; q.key_masked = maskKey(p.api_key || ''); return q; }) };
}

function llmRequest(profile, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(profile.base_url.replace(/\/$/, '') + '/chat/completions');
    const lib = u.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body);
    const req = lib.request(u, {
      method: 'POST', timeout: 90e3,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (profile.api_key || ''), 'Content-Length': Buffer.byteLength(payload) },
    }, (res) => {
      const cs = []; res.on('data', (d) => cs.push(d));
      res.on('end', () => {
        const txt = Buffer.concat(cs).toString('utf8');
        try {
          if (res.statusCode >= 400) return reject(new Error(`LLM ${res.statusCode}: ${txt.slice(0, 300)}`));
          resolve(JSON.parse(txt));
        } catch (e) { reject(new Error('LLM 返回非 JSON: ' + txt.slice(0, 200))); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('LLM 超时')));
    req.write(payload); req.end();
  });
}

// ---------- 工具集（与 API.md 契约同源） ----------
const TOOLS = {
  quote: {
    desc: '查询股票/指数实时行情（现价、涨跌、量比、换手、PE、五档、涨跌停）',
    schema: { type: 'object', properties: { codes: { type: 'string', description: '逗号分隔，如 sz002185,sh600227' } }, required: ['codes'] },
    run: async ({ codes }) => (await D.quote(codes.split(/[,，\s]+/).filter(Boolean))).map((q) => ({ 名称: q.name, 代码: q.code, 现价: q.price, 涨跌: q.pct, 昨收: q.prev, 今开: q.open, 高: q.high, 低: q.low, 均价: q.avg, 量比: q.vol_ratio, 换手: q.turn, PE: q.pe, 成交额亿: q.amount, 涨停: q.limit_up, 跌停: q.limit_down })),
  },
  kline: {
    desc: '查询日K线（前复权）与均线/位置指标',
    schema: { type: 'object', properties: { code: { type: 'string' }, days: { type: 'number' } }, required: ['code'] },
    run: async ({ code, days = 30 }) => ({ indicators: await D.indicators(code, days || 30), recent: (await D.kline(code, 30) || []).slice(-10) }),
  },
  flow: {
    desc: '查询逐日主力资金净流入（亿元；main=主力 elg=超大单 big=大单 mid=中单 small=小单）',
    schema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
    run: async ({ code }) => (await D.flow(code)) || '（东财资金流接口暂不可用，勿据此编造）',
  },
  sectors: {
    desc: '查询当日行业/概念板块涨跌与主力净流入排行',
    schema: { type: 'object', properties: { type: { type: 'string', enum: ['industry', 'concept'] }, top: { type: 'number' } } },
    run: async ({ type = 'industry', top = 15 }) => (await D.sectors(type, top)) || '（东财板块接口暂不可用）',
  },
  sentiment: { desc: '查询大盘情绪温度（0-100）与警示', schema: { type: 'object', properties: {} }, run: async () => await D.sentiment() },
  news: {
    desc: '查询最新财经快讯', schema: { type: 'object', properties: { limit: { type: 'number' } } },
    run: async ({ limit = 15 }) => (await D.news(limit)) || '（快讯源不可用）',
  },
  calendar: {
    desc: '查询交易日历（month=YYYY-MM）', schema: { type: 'object', properties: { month: { type: 'string' } }, required: ['month'] },
    run: async ({ month }) => { const c = await D.calendar(month); return { trading_count: c.trading_count, days: c.days.filter((d) => d.is_trading).map((d) => d.date) }; },
  },
};
const TOOL_SCHEMAS = Object.entries(TOOLS).map(([name, t]) => ({
  type: 'function', function: { name, description: t.desc, parameters: t.schema },
}));

const SYS = `你是 BlueHunter 量化工作台的股票研究助手。规则：
1) 只基于工具返回的数据说话，数据缺失就明说缺失，绝不编造数字。
2) 回答结构：结论(1-2句) → 依据(数据点) → 风险与失效条件 → 操作参考位（若数据支持）。
3) 你服务的小白散户居多，说人话，别堆术语。
4) 结尾不用你自己加免责声明，系统会统一追加。`;

// 从问题里抓 6 位代码或常见名
function extractCodes(q) {
  const raw = q.match(/\b(?:sh|sz|bj)?\d{6}\b/g) || [];
  const NAME_MAP = { 华天: 'sz002185', 赤天化: 'sh600227', 金牛: 'sh600722', 内蒙一机: 'sh600967', 生益: 'sh600183', 慈文: 'sz002343', 文投: 'sh600715', 沪电: 'sz002463', 景旺: 'sh603228', 海康: 'sz002415', 紫金: 'sh601899', 长电: 'sh600584', 中天: 'sh600522', 通富: 'sz002156', 华胜: 'sh600410', 新能: 'sz000595', 有研: 'sh600206', 山子: 'sz000981', 埃斯顿: 'sz002747', 亨通: 'sh600487', 浙文: 'sh600633', 安洁: 'sz002635', 航天电子: 'sh600879', 雪人: 'sz002639', 胜利: 'sz000407', 水发: 'sh603318', 华电: 'sh600396' };
  const codes = [...raw];
  for (const [k, v] of Object.entries(NAME_MAP)) if (q.includes(k) && !codes.includes(v)) codes.push(v);
  return codes.map((c) => {
    if (/^(sh|sz|bj)\d{6}$/.test(c)) return c;
    const d = c.replace(/\D/g, '').slice(-6);
    if (/^[569]/.test(d)) return 'sh' + d;
    if (/^[0-3]/.test(d)) return (d.startsWith('8') || d.startsWith('4')) ? 'bj' + d : 'sz' + d;
    return c;
  });
}

async function ask(question, ref = {}) {
  const cfg = loadCfg();
  const profile = cfg.profiles.find((p) => p.id === cfg.active) || cfg.profiles[0];
  if (!profile || !profile.api_key) throw Object.assign(new Error('未配置 AI 模型 API Key，请到「系统管理 → AI 模型配置」填写'), { code: 'NO_PROFILE' });

  const tools_called = [];
  async function callTool(name, args) {
    const s = Date.now();
    try {
      const result = await TOOLS[name].run(args);
      tools_called.push({ tool: name, args, ms: Date.now() - s, ok: true });
      return result;
    } catch (e) {
      tools_called.push({ tool: name, args, ms: Date.now() - s, ok: false, error: String(e.message).slice(0, 120) });
      return null;
    }
  }

  let codes = ref.code ? [ref.code] : extractCodes(question);
  const wantMarket = /大盘|情绪|指数|今天市场|行情怎么样/.test(question) || ref.type === 'market';

  if (profile.tool_calling) {
    const messages = [{ role: 'system', content: SYS }, { role: 'user', content: question }];
    for (let round = 0; round < 6; round++) {
      const resp = await llmRequest(profile, { model: profile.model, temperature: profile.temperature ?? 0.4, messages, tools: TOOL_SCHEMAS });
      const msg = resp.choices?.[0]?.message || {};
      if (!msg.tool_calls?.length) { messages.push({ role: 'assistant', content: msg.content || '' }); break; }
      messages.push(msg);
      for (const tc of msg.tool_calls) {
        let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) {}
        const fn = TOOLS[tc.function.name];
        const result = fn ? await callTool(tc.function.name, args) : '未知工具';
        messages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
      }
    }
    const final = await llmRequest(profile, { model: profile.model, temperature: profile.temperature ?? 0.4, messages });
    return { answer: final.choices?.[0]?.message?.content || '（模型无回答）', tools_called, disclaimer: DISCLAIMER, model: `${profile.provider}:${profile.model}` };
  }

  // —— 预取模式（默认，兼容一切 openai 兼容端点）——
  const ctx = {};
  if (codes.length) {
    ctx['实时行情'] = await callTool('quote', { codes: codes.slice(0, 6).join(',') });
    ctx['K线与技术位'] = await callTool('kline', { code: codes[0], days: 30 });
    ctx['主力资金逐日'] = await callTool('flow', { code: codes[0] });
  }
  if (wantMarket || !codes.length) {
    ctx['情绪温度'] = await callTool('sentiment', {});
    ctx['行业板块'] = await callTool('sectors', { type: 'industry', top: 12 });
    ctx['概念板块'] = await callTool('sectors', { type: 'concept', top: 12 });
  }
  ctx['最新快讯'] = await callTool('news', { limit: 10 });

  const userMsg = `用户问题：${question}\n\n我已调用工具取到如下实时数据（JSON）。只基于这些数据回答；某项为 null 或缺失就在回答里说明取不到：\n${JSON.stringify(ctx).slice(0, 24000)}`;
  const resp = await llmRequest(profile, {
    model: profile.model, temperature: profile.temperature ?? 0.4,
    messages: [{ role: 'system', content: SYS }, { role: 'user', content: userMsg }],
  });
  return { answer: resp.choices?.[0]?.message?.content || '（模型无回答）', tools_called, disclaimer: DISCLAIMER, model: `${profile.provider}:${profile.model}` };
}

module.exports = { ask, loadCfg, saveCfg, publicCfg, DISCLAIMER, TOOLS, extractCodes };
