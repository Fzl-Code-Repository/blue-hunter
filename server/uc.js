// uc.js — F-All 账户中心客户端（v2 tsrw-user-center 8081 RS256+JWKS，v1 f-all 8788 HMAC 兜底）
// 离线验签：v2 拉 /oauth2/jwks 缓存，用 node:crypto 验 RS256 JWT；v1 用共享 secret 验 HMAC token。
// 账户中心没起时全部降级为「游客模式」，不阻塞工作台其它功能。
const http = require('http');
const crypto = require('crypto');

const V2 = { host: '127.0.0.1', port: 8081 };
const V1 = { host: '127.0.0.1', port: 8788 };
const V1_SECRET = process.env.FALL_UC_SECRET || 'f-all-dev-secret';

let mode = null; // 'v2' | 'v1' | 'off'
let probeAt = 0;
let jwks = null, jwksAt = 0;

function req(host, port, path, method = 'GET', body = null, headers = {}, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request({ host, port, path, method, timeout, headers: { 'Content-Type': 'application/json', ...headers, ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}) } }, (res) => {
      const cs = []; res.on('data', (d) => cs.push(d));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(cs).toString('utf8')) }); } catch (e) { reject(new Error('bad json ' + res.statusCode)); } });
    });
    r.on('error', reject); r.on('timeout', () => r.destroy(new Error('timeout')));
    if (payload) r.write(payload);
    r.end();
  });
}

async function probe() {
  if (mode && Date.now() - probeAt < 60e3) return mode;
  probeAt = Date.now();
  try { const r = await req(V2.host, V2.port, '/api/health'); mode = r.status < 500 ? 'v2' : 'off'; }
  catch (e) {
    try { const r = await req(V1.host, V1.port, '/api/health'); mode = r.status < 500 ? 'v1' : 'off'; }
    catch (e2) { mode = 'off'; }
  }
  return mode;
}

// ---- v2 RS256 JWT 离线验签 ----
function fromB64url(s) { return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
async function getJwks() {
  if (jwks && Date.now() - jwksAt < 3600e3) return jwks;
  const r = await req(V2.host, V2.port, '/oauth2/jwks');
  jwks = r.json.keys || []; jwksAt = Date.now();
  return jwks;
}
async function verifyV2(token) {
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return null;
  const keys = await getJwks();
  const header = JSON.parse(fromB64url(h).toString('utf8'));
  const key = keys.find((k) => k.kid === header.kid) || keys[0];
  if (!key) return null;
  const pub = crypto.createPublicKey({ key, format: 'jwk' });
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), pub, fromB64url(sig));
  if (!ok) return null;
  const claims = JSON.parse(fromB64url(p).toString('utf8'));
  if (claims.exp && claims.exp * 1000 < Date.now()) return null;
  return { sub: claims.sub, name: claims.preferred_username || claims.sub, exp: claims.exp };
}
// ---- v1 HMAC token（格式 base64(payload).sig）----
function verifyV1(token) {
  const [payloadB64, sig] = token.split('.');
  if (!payloadB64 || !sig) return null;
  const expect = crypto.createHmac('sha256', V1_SECRET).update(payloadB64).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (sig.length !== expect.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const p = JSON.parse(Buffer.from(payloadB64, 'base64').toString('utf8'));
    if (p.exp && p.exp * 1000 < Date.now()) return null;
    return { sub: p.uid || p.sub, name: p.name || p.nick || p.uid };
  } catch (e) { return null; }
}

async function verify(token) {
  const m = await probe();
  if (m === 'v2') { try { return await verifyV2(token); } catch (e) { return null; } }
  if (m === 'v1') return verifyV1(token);
  return null;
}

// 代理登录（前端把账密交给后端转投账户中心，避免 CORS 与密钥暴露）
async function login(user, pass) {
  const m = await probe();
  if (m === 'v2') {
    const r = await req(V2.host, V2.port, '/api/auth/login', 'POST', { username: user, password: pass });
    const d = r.json?.data || r.json;
    return { ok: !!d?.token, mode: 'v2', token: d?.token, user: { sub: d?.user?.id || d?.sub, name: d?.user?.username || user } };
  }
  if (m === 'v1') {
    const r = await req(V1.host, V1.port, '/api/login', 'POST', { username: user, password: pass });
    return { ok: r.json?.ok !== false && !!r.json?.token, mode: 'v1', token: r.json?.token, user: r.json?.user || { name: user } };
  }
  return { ok: false, error: '账户中心未运行（v2:8081 / v1:8788 都探测失败），当前为游客模式' };
}
async function register(username, password, nick) {
  const m = await probe();
  if (m === 'v2') { const r = await req(V2.host, V2.port, '/api/auth/register', 'POST', { username, password, nickname: nick }); return { ok: r.json?.code === 0 || r.status < 400, mode: 'v2', raw: r.json }; }
  if (m === 'v1') { const r = await req(V1.host, V1.port, '/api/register', 'POST', { username, password, nick }); return { ok: r.json?.ok !== false, mode: 'v1', raw: r.json }; }
  return { ok: false, error: '账户中心未运行' };
}
function status() { return { mode }; }

module.exports = { verify, login, register, probe, status };
