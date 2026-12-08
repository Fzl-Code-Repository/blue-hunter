/* ============================================================
   BlueHunter · 量化分析工作台 · 共享运行时 (零依赖)
   - 侧边导航 / 顶栏 / 左下常驻指数条 (5s 轮询)
   - BH.api 请求封装 + 演示数据回退 (?mock=1 或 fetch 失败)
   - 主题切换 (localStorage) / 数字滚动 / 粒子背景 / Canvas 图表
   - 问 AI 弹窗 / 骨架屏 / 空态 / Toast / 免责声明
   ============================================================ */
(function () {
  'use strict';

  var BH = window.BH = window.BH || {};
  BH.version = '1.1.0';

  /* 科技视觉层：脚本同步注入，16 页无需各自改 <head> */
  (function injectTech() {
    try {
      if (document.querySelector('link[data-tech]')) return;
      var l = document.createElement('link');
      l.rel = 'stylesheet';
      l.href = 'tech.css';
      l.setAttribute('data-tech', '1');
      (document.head || document.documentElement).appendChild(l);
    } catch (e) {}
  })();

  /* ================= 基础工具 ================= */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtDateTime(d) {
    return fmtDate(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function fmtHM(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function hashSeed(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rand01(key) { return mulberry32(hashSeed(String(key)))(); }
  function prefersReduced() {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }
  function debounce(fn, ms) {
    var t; return function () {
      var args = arguments, self = this;
      clearTimeout(t); t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  var fmt = {
    num: function (v, d) {
      if (v == null || isNaN(v)) return '--';
      d = d == null ? 2 : d;
      var s = Number(v).toFixed(d);
      var parts = s.split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      return parts.join('.');
    },
    int: function (v) { return v == null || isNaN(v) ? '--' : Math.round(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); },
    pct: function (v, d, sign) {
      if (v == null || isNaN(v)) return '--';
      d = d == null ? 2 : d;
      var s = Number(v).toFixed(d);
      return ((sign !== false && v > 0) ? '+' : '') + s + '%';
    },
    amt: function (v) {
      if (v == null || isNaN(v)) return '--';
      if (Math.abs(v) >= 10000) return (v / 10000).toFixed(2) + '万亿';
      return Number(v).toFixed(2) + '亿';
    },
    cls: function (v) { return v > 0 ? 'up' : (v < 0 ? 'down' : 'flat'); },
    time: function (ts) {
      if (!ts) return '--';
      var d = new Date(String(ts).replace(/-/g, '/'));
      return isNaN(d.getTime()) ? String(ts) : d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0');
    }
  };

  var store = {
    get: function (k, def) {
      try { var v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; }
    },
    set: function (k, v) {
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
    },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  var bus = {
    _m: {},
    on: function (evt, fn) { (this._m[evt] = this._m[evt] || []).push(fn); },
    emit: function (evt, data) { (this._m[evt] || []).forEach(function (fn) { try { fn(data); } catch (e) {} }); }
  };

  /* ================= 主题 ================= */
  var THEME_KEY = 'bh_theme';
  var theme = {
    get: function () { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; },
    set: function (t) {
      t = t === 'dark' ? 'dark' : 'light';
      if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
      else document.documentElement.removeAttribute('data-theme');
      store.set(THEME_KEY, t);
      var btn = $('#bh-theme');
      if (btn) {
        btn.innerHTML = icon(t === 'dark' ? 'sun' : 'moon');
        btn.setAttribute('title', t === 'dark' ? '切换为亮色' : '切换为深色');
      }
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', t === 'dark' ? '#04070f' : '#eef2f8');
      bus.emit('theme', t);
    },
    toggle: function () { this.set(this.get() === 'dark' ? 'light' : 'dark'); }
  };
  (function () {
    var t = store.get(THEME_KEY, 'light');
    if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  })();

  /* ================= 图标 ================= */
  var ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    bell: '<path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 01-3.4 0"/>',
    sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6-4"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',
    chain: '<circle cx="5" cy="12" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M7.4 10.8L16.6 6M7.4 13.2l9.2 4.8"/>',
    fund: '<path d="M3 7h18v12H3z"/><path d="M3 10h18"/><circle cx="16.5" cy="15" r="1" fill="currentColor" stroke="none"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18-3-3.5-3-14.5 0-18z"/>',
    filter: '<path d="M4 5h16l-6.5 7.5V19l-3 2v-8.5z"/>',
    eye: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
    signal: '<path d="M4 14l4-4 4 4 8-8"/><path d="M16 6h4v4"/>',
    pie: '<path d="M12 3a9 9 0 109 9h-9z"/><path d="M15 3.5A9 9 0 0120.5 9H15z"/>',
    backtest: '<path d="M3 12a9 9 0 109-9"/><path d="M3 4v5h5"/><path d="M12 7v5l3 2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    chat: '<path d="M21 12a8 8 0 01-8 8H4l2-3a8 8 0 1115-5z"/><path d="M8 11h8M8 14h5"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="10" y="10" width="4" height="4"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    palette: '<path d="M12 3a9 9 0 100 18h1a2 2 0 001-3.7 2 2 0 011.7-3.3H18a3 3 0 003-3c0-4.5-4-8-9-8z"/><circle cx="7.5" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="16.5" cy="10" r="1" fill="currentColor" stroke="none"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15l.9 2.6L22 18.5l-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z"/>',
    alert: '<path d="M12 3L2.5 20h19z"/><path d="M12 9v5"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none"/>',
    check: '<path d="M4 12.5l5 5L20 6.5"/>',
    refresh: '<path d="M21 12a9 9 0 11-2.6-6.4"/><path d="M21 3v6h-6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevronDown: '<path d="M6 9l6 6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    play: '<path d="M8 5l12 7-12 7z"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4L10 14"/><path d="M20 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1h5"/>',
    heart: '<path d="M12 21s-8-5-8-11a4.5 4.5 0 018-2.8A4.5 4.5 0 0120 10c0 6-8 11-8 11z"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
    share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.2 10.8l7.6-3.6M8.2 13.2l7.6 3.6"/>',
    comment: '<path d="M21 11.5a8 8 0 01-8.5 8L4 21l1.5-4A8 8 0 1121 11.5z"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    zap: '<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>',
    edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M13 5l4 4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
    key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M14 9l2 2"/>',
    coins: '<ellipse cx="9" cy="6" rx="6" ry="2.5"/><path d="M3 6v5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6"/><path d="M9 13.5V17c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-6c0-1.2-2-2.2-4.5-2.4"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/>',
    arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    arrowDown: '<path d="M12 5v14M5 12l7 7 7-7"/>',
    logout: '<path d="M14 4h5a1 1 0 011 1v14a1 1 0 01-1 1h-5"/><path d="M9 8l-4 4 4 4M5 12h11"/>',
    login: '<path d="M10 4H5a1 1 0 00-1 1v14a1 1 0 001 1h5"/><path d="M15 8l4 4-4 4M19 12H8"/>',
    activity: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5"/>'
  };
  function icon(name, cls) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"' +
      (cls ? ' class="' + cls + '"' : '') + '>' + (ICONS[name] || '') + '</svg>';
  }

  var BRAND_LOGO =
    '<svg class="brand-logo" viewBox="0 0 40 40" fill="none">' +
    '<defs><linearGradient id="bhLogoGrad" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#2f7dff"/><stop offset="1" stop-color="#35d0ff"/></linearGradient></defs>' +
    '<path d="M20 2.8l14.4 5.1v9.9c0 9.3-6.1 16.2-14.4 19.4C11.7 34 5.6 27.1 5.6 17.8V7.9L20 2.8z" fill="rgba(47,125,255,.13)" stroke="url(#bhLogoGrad)" stroke-width="1.5"/>' +
    '<path d="M13.5 25.5V14.5h4.6a2.9 2.9 0 010 5.8h-4.6m4.6 0a2.9 2.9 0 010 5.2" stroke="url(#bhLogoGrad)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M26.5 14.5v11m0-5.5h-5.2m5.2-5.5h-5.2" stroke="url(#bhLogoGrad)" stroke-width="1.8" stroke-linecap="round"/>' +
    '</svg>';

  /* ================= 科技装饰层 ================= */
  /* hero 电路纹理、卡片角标等全部由 tech.css 的伪元素承担（不参与布局）。
     这里只保留对外接口：在指定容器放一个旋转雷达装饰。装饰失败静默忽略。 */
  BH.radarDeco = function (el) {
    el = typeof el === 'string' ? $(el) : el;
    if (!el || el.querySelector('.hb-radar-deco')) return;
    var d = document.createElement('div');
    d.className = 'hb-radar-deco';
    d.innerHTML = '<svg viewBox="0 0 240 240" width="100%" height="100%" aria-hidden="true">' +
      '<g fill="none" stroke="currentColor" stroke-opacity=".26">' +
      '<circle cx="120" cy="120" r="104"/><circle cx="120" cy="120" r="74"/><circle cx="120" cy="120" r="44"/></g>' +
      '<path class="hb-sweep" d="M120 120 L120 16 A104 104 0 0 1 210 78 Z" fill="currentColor" opacity=".16"/>' +
      '</svg>';
    el.style.position = el.style.position || 'relative';
    el.appendChild(d);
  };

  /* ================= 导航配置 ================= */
  var NAV = [
    { label: '行情监控', items: [
      { key: 'index', txt: '市场总览', href: 'index.html', icon: 'grid' },
      { key: 'radar', txt: '异动雷达', href: 'radar.html', icon: 'radar' },
      { key: 'chain', txt: '产业链图谱', href: 'chain.html', icon: 'chain', tag: 'New' },
      { key: 'fund', txt: '基金广场', href: 'fund.html', icon: 'fund', tag: 'New' },
      { key: 'macro', txt: '宏观罗盘', href: 'macro.html', icon: 'globe', tag: 'New' },
      { key: 'screener', txt: '股票筛选', href: 'screener.html', icon: 'filter' },
      { key: 'watchlist', txt: '观察列表', href: 'watchlist.html', icon: 'eye' }
    ]},
    { label: '策略交易', items: [
      { key: 'signal', txt: '策略信号', href: 'signal.html', icon: 'signal' },
      { key: 'portfolio', txt: '投资组合', href: 'portfolio.html', icon: 'pie' },
      { key: 'backtest', txt: '历史回测', href: 'backtest.html', icon: 'backtest' }
    ]},
    { label: '资讯社区', items: [
      { key: 'calendar', txt: '交易日历', href: 'calendar.html', icon: 'calendar' },
      { key: 'community', txt: '投研社区', href: 'community.html', icon: 'chat' }
    ]},
    { label: '系统管理', items: [
      { key: 'settings', txt: 'AI 模型配置', href: 'settings.html#ai', icon: 'cpu' },
      { key: 'settings-theme', txt: '主题外观', href: 'settings.html#theme', icon: 'palette' },
      { key: 'settings-account', txt: '账户与积分', href: 'settings.html#account', icon: 'user' }
    ]}
  ];

  var INDEX_CODES = 'sh000001,sz399001,sz399006,hkHSI';

  var Q = new URLSearchParams(location.search);

  BH.fmt = fmt;
  BH.fmtDate = fmtDate;
  BH.fmtDateTime = fmtDateTime;
  BH.fmtHM = fmtHM; BH.esc = esc; BH.$ = $; BH.$$ = $$;
  BH.icon = icon; BH.store = store; BH.on = bus.on.bind(bus);
  BH.theme = theme; BH.q = Q; BH.clamp = clamp;

  /* ================= Toast ================= */
  function ensureToastRoot() {
    var root = $('#bh-toast-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'bh-toast-root';
      root.className = 'toast-root';
      document.body.appendChild(root);
    }
    return root;
  }
  var TOAST_ICON = { info: 'info', success: 'check', error: 'alert', warn: 'alert' };
  function toast(msg, type, ms) {
    type = type || 'info';
    var root = ensureToastRoot();
    var el = document.createElement('div');
    el.className = 'toast ' + type;
    el.innerHTML = '<span class="ticon">' + icon(TOAST_ICON[type] || 'info') + '</span><div>' + esc(msg) + '</div>';
    root.appendChild(el);
    var timer = setTimeout(remove, ms || 3200);
    function remove() {
      clearTimeout(timer);
      if (!el.parentNode) return;
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
    }
    el.addEventListener('click', remove);
  }

  /* ================= 演示数据模式 & API 封装 ================= */
  var isFile = location.protocol === 'file:';
  var mockActive = isFile || Q.get('mock') === '1';
  var fallbackAnnounced = false;
  function setDemoChip() {
    var chip = $('#bh-demo-chip');
    if (chip) chip.style.display = 'inline-flex';
  }
  function clone(v) {
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function api(path, opts) {
    opts = opts || {};
    var method = (opts.method || 'GET').toUpperCase();
    var body = opts.body;
    // 慢接口（如 /api/market/briefing 冷缓存要 15s+）可单独放宽超时
    var tmo = opts.timeout || 8000;

    function doFetch() {
      return new Promise(function (resolve, reject) {
        var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, tmo);
        var headers = { 'Accept': 'application/json' };
        if (body != null) headers['Content-Type'] = 'application/json';
        var token = store.get('bh_token', null);
        if (token) headers['Authorization'] = 'Bearer ' + token;
        fetch(path, {
          method: method,
          headers: headers,
          body: body == null ? undefined : JSON.stringify(body),
          signal: ctrl ? ctrl.signal : undefined
        }).then(function (res) {
          clearTimeout(timer);
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        }).then(function (j) {
          if (!j || j.ok !== true) throw new Error((j && j.error) || '接口返回异常');
          resolve(j.data);
        }).catch(function (err) {
          clearTimeout(timer);
          // AbortError = 只是这一次太慢，不代表后端挂了：本次用演示数据，但不污染整页
          err = (err && err.name === 'AbortError') ? { slow: true, message: '接口响应超时' } : err;
          reject(err);
        });
      });
    }

    var task = mockActive ? Promise.reject({ demo: true }) : doFetch();
    return task.catch(function (e) {
      // 只有真正的网络/接口故障才整页切演示；单次超时（slow）只回退这一次，避免一个慢接口把全页拖成假数据
      if (!mockActive && !(e && e.slow)) {
        mockActive = true;
        setDemoChip();
        if (!fallbackAnnounced) {
          fallbackAnnounced = true;
          toast('后端接口暂不可用，已切换为内置演示数据', 'warn', 4200);
        }
      } else if (e && e.slow) {
        toast('该接口响应较慢，本次先用演示数据顶上', 'warn', 3000);
      }
      var result = mockResolve(path, method, body);
      if (result === MOCK_MISS) {
        toast('演示数据未覆盖接口：' + path, 'warn');
        return Promise.reject(new Error('mock miss'));
      }
      return new Promise(function (resolve) {
        setTimeout(function () { resolve(clone(result)); }, 130 + Math.random() * 180);
      });
    });
  }

  /* ================= 壳层：导航 / 顶栏 / 指数条 / 页脚 ================= */
  var NAME_INDEX = {};

  function currentNavKey() {
    var page = document.body.getAttribute('data-page') || 'index';
    if (page === 'settings') {
      var h = (location.hash || '').replace('#', '');
      if (h === 'theme') return 'settings-theme';
      if (h === 'account') return 'settings-account';
      return 'settings';
    }
    return page;
  }

  function navItemTop(key) {
    var wrap = $('#bh-sidebar .nav-wrap');
    var el = wrap ? $('.nav-item[data-key="' + key + '"]', wrap) : null;
    if (!wrap || !el) return null;
    var wr = wrap.getBoundingClientRect();
    var ir = el.getBoundingClientRect();
    return ir.top - wr.top + wrap.scrollTop;
  }

  function positionNavSlider(prevKey, activeKey, animate) {
    var slide = $('#bh-nav-slide');
    if (!slide) return;
    var activeTop = navItemTop(activeKey);
    if (activeTop == null) { slide.style.opacity = '0'; return; }
    var prevTop = prevKey ? navItemTop(prevKey) : null;
    slide.style.opacity = '1';
    if (animate !== false && prevTop != null && prevTop !== activeTop && !prefersReduced()) {
      slide.style.transition = 'none';
      slide.style.transform = 'translateY(' + prevTop + 'px)';
      void slide.offsetHeight;
      requestAnimationFrame(function () {
        slide.style.transition = '';
        slide.style.transform = 'translateY(' + activeTop + 'px)';
      });
    } else {
      slide.style.transition = 'none';
      slide.style.transform = 'translateY(' + activeTop + 'px)';
      requestAnimationFrame(function () { slide.style.transition = ''; });
    }
  }

  function buildSidebar() {
    var sb = $('#bh-sidebar');
    if (!sb) return;
    var active = currentNavKey();
    var prev = store.get('bh_nav_last', null);
    var html = '<div class="brand">' + BRAND_LOGO +
      '<div class="brand-text"><div class="brand-name">Blue<em>Hunter</em></div>' +
      '<div class="brand-sub">QUANT WORKBENCH</div></div></div>' +
      '<div class="nav-wrap"><div class="nav-slide" id="bh-nav-slide" style="opacity:0"></div>';
    NAV.forEach(function (group) {
      html += '<div class="nav-group"><div class="nav-group-label">' + group.label + '</div><div class="nav-list">';
      group.items.forEach(function (it) {
        html += '<a class="nav-item' + (it.key === active ? ' active' : '') + '" data-key="' + it.key + '" href="' + it.href + '">' +
          icon(it.icon) + '<span class="nav-txt">' + it.txt + '</span>' +
          (it.tag ? '<span class="new-tag">' + it.tag + '</span>' : '') + '</a>';
      });
      html += '</div></div>';
    });
    html += '</div><div class="index-bar" id="bh-indexbar"></div>';
    sb.innerHTML = html;
    requestAnimationFrame(function () { positionNavSlider(prev, active, prev != null); });
    window.addEventListener('resize', debounce(function () { positionNavSlider(null, currentNavKey(), false); }, 120));
    store.set('bh_nav_last', active);
    renderIndexSkeleton();
    refreshIndices();
  }

  function normalizeCode(q) {
    q = String(q || '').trim();
    if (!q) return '';
    var low = q.toLowerCase();
    if (/^(sh|sz|bj|hk)[0-9a-z.]+$/.test(low)) return low;
    if (/^\d{5}$/.test(q)) return 'hk' + q;
    if (/^\d{6}$/.test(q)) {
      if (/^6/.test(q)) return 'sh' + q;
      if (/^(0|3)/.test(q)) return 'sz' + q;
      if (/^(4|8)/.test(q)) return 'bj' + q;
    }
    return '';
  }

  function searchToStock(raw) {
    raw = String(raw || '').trim();
    if (!raw) { toast('请输入证券代码或名称', 'info', 2000); return; }
    var code = normalizeCode(raw);
    if (!code) {
      var hit = null;
      var keys = Object.keys(NAME_INDEX);
      for (var i = 0; i < keys.length; i++) {
        var nm = NAME_INDEX[keys[i]];
        if (nm === raw) { hit = keys[i]; break; }
        if (!hit && nm.indexOf(raw) > -1) hit = keys[i];
      }
      code = hit || raw;
      if (!hit) toast('未匹配到「' + raw + '」，将按代码打开演示详情', 'info', 2600);
    }
    location.href = 'stock.html?code=' + encodeURIComponent(code);
  }

  function buildTopbar() {
    var tb = $('#bh-topbar');
    if (!tb) return;
    var title = document.body.getAttribute('data-title') || 'BlueHunter';
    var desc = document.body.getAttribute('data-desc') || '量化分析工作台';
    tb.innerHTML =
      '<div class="topbar-title"><h1>' + esc(title) + '</h1><p>' + esc(desc) + '</p></div>' +
      '<form class="topbar-search" id="bh-search" role="search">' + icon('search') +
      '<input id="bh-search-input" type="search" placeholder="搜索代码 / 名称 / 拼音" autocomplete="off" spellcheck="false"><kbd>↵</kbd></form>' +
      '<span class="demo-chip" id="bh-demo-chip" style="display:none"><i></i>演示数据</span>' +
      '<button class="icon-btn" id="bh-bell" title="通知">' + icon('bell') + '<span class="red-dot"></span></button>' +
      '<button class="icon-btn" id="bh-theme" title="切换主题">' + icon(theme.get() === 'dark' ? 'sun' : 'moon') + '</button>' +
      '<button class="login-btn" id="bh-login">' + icon('user') + '登录</button>';

    $('#bh-theme', tb).addEventListener('click', function () { theme.toggle(); });
    $('#bh-bell', tb).addEventListener('click', function () { toast('暂无新通知 · 指数行情每 5 秒自动刷新', 'info'); });
    $('#bh-login', tb).addEventListener('click', function () {
      if (store.get('bh_token', null)) { toast('已登录 F-All 用户中心（演示会话）', 'success'); return; }
      location.href = 'settings.html#account';
    });
    $('#bh-search', tb).addEventListener('submit', function (e) {
      e.preventDefault();
      searchToStock($('#bh-search-input', tb).value);
    });
    if (mockActive) setDemoChip();
  }

  function footerHTML() {
    return '<div class="disclaimer-card">' + icon('shield') +
      '<div><b>免责声明</b> · 本站全部行情、指标、策略信号与 AI 生成内容仅供研究学习，不构成投资建议。市场有风险，投资需谨慎。</div></div>' +
      '<div class="app-foot-meta"><span>BlueHunter Quant Workbench v' + BH.version +
      ' · 数据源：腾讯行情 / 东方财富 / 新浪财经' + (mockActive ? ' · 演示数据模式' : '') + '</span>' +
      '<span>© 2026 BlueHunter · 仅供研究，不构成投资建议</span></div>';
  }
  function disclaimer() {
    var ft = $('#bh-footer');
    if (ft) ft.innerHTML = footerHTML();
    return footerHTML();
  }

  /* ---------- 左下常驻指数条 ---------- */
  var indexRowsBuilt = false;
  var indexLastPct = {};
  var INDEX_SHORT = { sh000001: '上证', sz399001: '深证', sz399006: '创业板', hkHSI: '恒生' };

  function renderIndexSkeleton() {
    var el = $('#bh-indexbar');
    if (!el) return;
    var rows = '';
    for (var i = 0; i < 4; i++) {
      rows += '<div class="index-row"><span class="name sk sk-line" style="width:34px;height:9px;margin:5px 0"></span>' +
        '<span class="sk sk-line" style="width:64px;height:9px;margin:5px 0"></span></div>';
    }
    el.innerHTML = '<div class="index-bar-hd"><span class="flex gap6 xs dim"><span class="dot"></span>指数行情</span>' +
      '<span class="xs dim">加载中</span></div>' + rows +
      '<div class="index-bar-ft"><span>5s 自动刷新</span><span>腾讯行情</span></div>';
  }

  function renderIndices(list) {
    var el = $('#bh-indexbar');
    if (!el || !list || !list.length) return;
    if (!indexRowsBuilt) {
      var rows = list.map(function (q) {
        return '<div class="index-row" data-code="' + esc(q.code) + '">' +
          '<span class="name">' + esc(INDEX_SHORT[q.code] || q.name) + '</span>' +
          '<span class="val num" data-v>' + fmt.num(q.price) + '</span>' +
          '<span class="pct num ' + fmt.cls(q.pct) + '" data-p>' + fmt.pct(q.pct) + '</span></div>';
      }).join('');
      el.innerHTML = '<div class="index-bar-hd"><span class="flex gap6 xs dim"><span class="dot"></span>指数行情</span>' +
        '<span class="xs dim" data-time>--:--:--</span></div>' + rows +
        '<div class="index-bar-ft"><span>5s 自动刷新</span><span>腾讯行情</span></div>';
      indexRowsBuilt = true;
    }
    list.forEach(function (q) {
      var row = $('.index-row[data-code="' + q.code + '"]', el);
      if (!row) return;
      var vEl = $('[data-v]', row);
      var pEl = $('[data-p]', row);
      if (vEl) BH.roll(vEl, q.price, { decimals: 2 });
      if (pEl) {
        pEl.textContent = fmt.pct(q.pct);
        pEl.className = 'pct num ' + fmt.cls(q.pct);
      }
      var prev = indexLastPct[q.code];
      if (prev != null && prev !== q.pct) {
        row.classList.remove('flash-up', 'flash-down');
        void row.offsetHeight;
        row.classList.add(q.pct > prev ? 'flash-up' : 'flash-down');
      }
      indexLastPct[q.code] = q.pct;
    });
    var tEl = $('[data-time]', el);
    var t = list[0] && list[0].time ? String(list[0].time).slice(-8) : fmtDateTime(new Date()).slice(-8);
    if (tEl) tEl.textContent = t;
  }

  function refreshIndices() {
    api('/api/quote?codes=' + INDEX_CODES).then(renderIndices).catch(function () {});
  }

  BH.api = api;
  BH.toast = toast;
  BH.disclaimer = disclaimer;
  BH.normalizeCode = normalizeCode;
  BH.isMock = function () { return mockActive; };

  /* ================= 演示数据 · 基础行情 ================= */
  var MOCK_MISS = { miss: true };
  function r2(v) { return Math.round(v * 100) / 100; }

  var QUOTE_META = {
    sh000001: { name: '上证指数', prev: 3321.45, pct: 0.64, kind: 'index' },
    sz399001: { name: '深证成指', prev: 10792.8, pct: 0.49, kind: 'index' },
    sz399006: { name: '创业板指', prev: 2146.9, pct: 0.53, kind: 'index' },
    hkHSI: { name: '恒生指数', prev: 24402.5, pct: -0.34, kind: 'index' },
    sh000300: { name: '沪深300', prev: 3902.1, pct: 0.41, kind: 'index' },
    sh000688: { name: '科创50', prev: 1019.3, pct: 0.52, kind: 'index' },
    sz300750: { name: '宁德时代', prev: 246.8, pct: -1.26 },
    sh600519: { name: '贵州茅台', prev: 1432.0, pct: 0.83 },
    sz002185: { name: '华天科技', prev: 9.86, pct: -2.33 },
    sh688981: { name: '中芯国际', prev: 78.35, pct: 0.98 },
    sz300308: { name: '中际旭创', prev: 138.5, pct: 3.12 },
    sh601127: { name: '赛力斯', prev: 92.4, pct: 1.87 },
    sz002594: { name: '比亚迪', prev: 248.9, pct: -0.62 },
    sh600036: { name: '招商银行', prev: 34.22, pct: -0.15 },
    sz000858: { name: '五粮液', prev: 128.5, pct: -1.05 },
    sh688256: { name: '寒武纪', prev: 512.0, pct: 4.21 },
    sh600276: { name: '恒瑞医药', prev: 45.6, pct: 1.42 },
    sh603259: { name: '药明康德', prev: 58.4, pct: 2.05 },
    sh600111: { name: '北方稀土', prev: 23.5, pct: -1.87 },
    sh601899: { name: '紫金矿业', prev: 17.8, pct: 1.17 },
    sh688041: { name: '海光信息', prev: 138.6, pct: 2.64 },
    sz300502: { name: '新易盛', prev: 92.3, pct: 2.98 },
    sh601138: { name: '工业富联', prev: 22.86, pct: 1.31 },
    sz000977: { name: '浪潮信息', prev: 48.62, pct: 0.72 },
    sz002837: { name: '英维克', prev: 36.5, pct: -0.55 },
    sh600845: { name: '宝信软件', prev: 41.2, pct: 0.36 },
    sz002230: { name: '科大讯飞', prev: 46.8, pct: 0.91 },
    sz002920: { name: '德赛西威', prev: 118.5, pct: 1.62 },
    sh600588: { name: '用友网络', prev: 18.42, pct: -0.38 },
    sz000001: { name: '平安银行', prev: 11.28, pct: 0.27 },
    sh600900: { name: '长江电力', prev: 28.6, pct: 0.17 },
    sh601318: { name: '中国平安', prev: 51.4, pct: 0.78 },
    sz002460: { name: '赣锋锂业', prev: 32.6, pct: -2.15 },
    sz002466: { name: '天齐锂业', prev: 38.9, pct: -1.85 },
    sz300274: { name: '阳光电源', prev: 84.2, pct: 0.62 },
    sz300014: { name: '亿纬锂能', prev: 46.3, pct: -0.85 },
    sh688012: { name: '中微公司', prev: 188.2, pct: 1.98 },
    sz002371: { name: '北方华创', prev: 386.4, pct: 2.32 },
    sh600584: { name: '长电科技', prev: 36.8, pct: 0.98 },
    sh603501: { name: '韦尔股份', prev: 108.6, pct: 1.44 },
    sh600438: { name: '通威股份', prev: 24.6, pct: -2.44 },
    sh601600: { name: '中国铝业', prev: 7.84, pct: 0.76 },
    sh600547: { name: '山东黄金', prev: 25.9, pct: 1.28 },
    sh601888: { name: '中国中免', prev: 68.4, pct: -1.42 },
    sh603290: { name: '斯达半导', prev: 86.2, pct: 0.66 },
    sh601012: { name: '隆基绿能', prev: 17.86, pct: -1.68 }
  };

  function metaOf(code) {
    return QUOTE_META[code] || { name: NAME_INDEX[code] || ('代码 ' + String(code).toUpperCase()), prev: r2(6 + hashSeed(code) % 18000 / 100), pct: (hashSeed(code + 'p') % 900) / 100 - 4 };
  }

  function mockQuoteOne(code, now) {
    var meta = metaOf(code);
    var isIndex = meta.kind === 'index';
    var tt = Math.floor(now.getTime() / 5000);
    var phase = rand01(code) * Math.PI * 2;
    var wobble = (Math.sin(tt / 6 + phase) * 0.09 + Math.sin(tt / 17 + phase * 2) * 0.04) * (isIndex ? 0.35 : 1);
    var pct = meta.pct + wobble;
    var prev = meta.prev;
    var price = prev * (1 + pct / 100);
    var open = prev * (1 + (rand01(code + ':o') - 0.5) * 0.012);
    var high = Math.max(open, price) * (1 + rand01(code + ':h') * 0.006);
    var low = Math.min(open, price) * (1 - rand01(code + ':l') * 0.006);
    var amount = isIndex ? r2(6200 + rand01(code + ':a') * 5800) : r2(8 + rand01(code + ':a') * 72);
    var vol = Math.round(amount * 1e8 / price / 100);
    var tick = price > 100 ? 0.1 : 0.01;
    return {
      code: code,
      name: meta.name,
      price: r2(price),
      prev: r2(prev),
      open: r2(open),
      high: r2(high),
      low: r2(low),
      pct: r2(pct),
      vol: vol,
      amount: amount,
      turn: isIndex ? 0 : r2(0.6 + rand01(code + ':t') * 7.5),
      pe: isIndex ? 0 : r2(9 + rand01(code + ':pe') * 82),
      vol_ratio: isIndex ? 0 : r2(0.5 + rand01(code + ':vr') * 2.8),
      avg: r2((open + price + high + low) / 4),
      bid1: r2(price - tick),
      bid1_vol: Math.round(50 + rand01(code + ':bv') * 2600),
      ask1: r2(price + tick),
      ask1_vol: Math.round(50 + rand01(code + ':av') * 2600),
      limit_up: isIndex ? 0 : r2(prev * 1.1),
      limit_down: isIndex ? 0 : r2(prev * 0.9),
      time: fmtDateTime(now)
    };
  }

  function mockQuoteList(codes, now) {
    now = now || new Date();
    return codes.filter(Boolean).map(function (c) { return mockQuoteOne(c, now); });
  }

  function lastTradingDates(n) {
    var out = [];
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    while (out.length < n) {
      var wd = d.getDay();
      if (wd !== 0 && wd !== 6) out.unshift(fmtDate(d));
      d.setDate(d.getDate() - 1);
    }
    return out;
  }

  function mockKline(code, days) {
    days = days || 60;
    var meta = metaOf(code);
    var target = meta.prev;
    var rnd = mulberry32(hashSeed(code + ':k'));
    var dates = lastTradingDates(days);
    var raw = [];
    var c = 100;
    for (var i = 0; i < days; i++) {
      c = c * (1 + (rnd() - 0.478) * 0.035);
      raw.push(c);
    }
    var scale = target / raw[days - 1];
    var out = [];
    var prevClose = raw[0] * scale * 0.985;
    for (i = 0; i < days; i++) {
      var close = raw[i] * scale;
      var open = prevClose * (1 + (rnd() - 0.5) * 0.018);
      var high = Math.max(open, close) * (1 + rnd() * 0.012);
      var low = Math.min(open, close) * (1 - rnd() * 0.012);
      out.push({
        date: dates[i], open: r2(open), close: r2(close),
        high: r2(high), low: r2(low),
        vol: Math.round((0.55 + rnd() * 1.5) * 900000 / Math.max(1, close / 10))
      });
      prevClose = close;
    }
    return out;
  }

  function maOf(kline, n) {
    if (kline.length < n) return null;
    var s = 0;
    for (var i = kline.length - n; i < kline.length; i++) s += kline[i].close;
    return r2(s / n);
  }

  function mockIndicators(code) {
    var k = mockKline(code, 90);
    var last = k[k.length - 1].close;
    var h20 = 0, l20 = Infinity;
    for (var i = k.length - 20; i < k.length; i++) {
      h20 = Math.max(h20, k[i].high);
      l20 = Math.min(l20, k[i].low);
    }
    var c5 = k[k.length - 6] ? k[k.length - 6].close : last;
    var c20 = k[k.length - 21] ? k[k.length - 21].close : last;
    return {
      ma5: maOf(k, 5), ma10: maOf(k, 10), ma20: maOf(k, 20), ma60: maOf(k, 60),
      pos20: r2((last - l20) / Math.max(0.01, h20 - l20) * 100),
      high20: r2(h20), low20: r2(l20),
      chg5: r2((last / c5 - 1) * 100),
      chg20: r2((last / c20 - 1) * 100)
    };
  }

  function mockFlow(code, days) {
    days = days || 10;
    var rnd = mulberry32(hashSeed(code + ':flow'));
    var dates = lastTradingDates(days);
    return dates.map(function (d) {
      var main = r2((rnd() - 0.58) * 7);
      var elg = r2(main * (0.5 + rnd() * 0.25));
      var big = r2(main - elg);
      var mid = r2((rnd() - 0.5) * 3 - main * 0.35);
      var small = r2(-main - mid * 0.6 + (rnd() - 0.5) * 2);
      return { date: d, main: main, elg: elg, big: big, mid: mid, small: small };
    });
  }

  /* ================= 演示数据 · 产业链 ================= */
  var CHAINS = [
    { id: 'ai-compute', name: '人工智能与算力', color: '#2f6bff', segCount: 36, stockCount: 312,
      desc: '算力芯片 → 光模块 / 服务器 → 大模型应用，AI 基建景气沿产业链逐级传导',
      nodes: [
        ['up', 'AI 芯片', [['sh688256', '寒武纪'], ['sh688041', '海光信息']]],
        ['up', '光模块', [['sz300308', '中际旭创'], ['sz300502', '新易盛']]],
        ['mid', 'AI 服务器', [['sh601138', '工业富联'], ['sz000977', '浪潮信息']]],
        ['mid', '液冷温控', [['sz002837', '英维克'], ['sz301018', '申菱环境']]],
        ['mid', 'IDC 算力', [['sh600845', '宝信软件'], ['sz300383', '光环新网']]],
        ['down', '大模型应用', [['sz002230', '科大讯飞'], ['sh600588', '用友网络']]],
        ['down', '智能驾驶', [['sh601127', '赛力斯'], ['sz002920', '德赛西威']]]
      ],
      edges: [[0, 2], [1, 2], [0, 3], [1, 3], [2, 4], [2, 5], [1, 5], [4, 6]] },
    { id: 'lithium', name: '新能源锂电与储能', color: '#0b9e68', segCount: 42, stockCount: 286,
      desc: '锂矿 / 材料 → 电芯与 PCS → 储能集成与整车，成本与需求双周期共振',
      nodes: [
        ['up', '锂矿资源', [['sz002466', '天齐锂业'], ['sz002460', '赣锋锂业']]],
        ['up', '正负极材料', [['sh688005', '容百科技'], ['sz300073', '当升科技']]],
        ['up', '电解液', [['sz002709', '天赐材料'], ['sz300037', '新宙邦']]],
        ['mid', '电池电芯', [['sz300750', '宁德时代'], ['sz300014', '亿纬锂能']]],
        ['mid', 'PCS 变流', [['sz300274', '阳光电源'], ['sh688390', '固德威']]],
        ['down', '储能集成', [['sh605117', '德业股份'], ['sz002074', '国轩高科']]],
        ['down', '新能源整车', [['sz002594', '比亚迪'], ['sh601633', '长城汽车']]]
      ],
      edges: [[0, 3], [1, 3], [2, 3], [3, 4], [4, 5], [3, 6]] },
    { id: 'semiconductor', name: '半导体设备材料', color: '#7a5cff', segCount: 28, stockCount: 254,
      desc: '设备 / 材料 → 晶圆制造与封测 → 设计，国产替代主线持续兑现',
      nodes: [
        ['up', '半导体设备', [['sh688012', '中微公司'], ['sz002371', '北方华创']]],
        ['up', '半导体材料', [['sh688126', '沪硅产业'], ['sz300346', '南大光电']]],
        ['mid', '晶圆制造', [['sh688981', '中芯国际'], ['sh688347', '华虹公司']]],
        ['mid', '封装测试', [['sz002185', '华天科技'], ['sh600584', '长电科技']]],
        ['down', '芯片设计', [['sh603501', '韦尔股份'], ['sh688521', '芯原股份']]],
        ['down', '功率器件', [['sh603290', '斯达半导'], ['sh688187', '时代电气']]]
      ],
      edges: [[0, 2], [1, 2], [2, 3], [2, 4], [2, 5]] },
    { id: 'pv-wind', name: '光伏风电', color: '#e8890c', segCount: 33, stockCount: 231,
      desc: '硅料 / 整机 → 组件与逆变器 → 电站运营，供给出清后关注盈利修复',
      nodes: [
        ['up', '硅料硅片', [['sh600438', '通威股份'], ['sh688303', '大全能源']]],
        ['up', '风电整机', [['sz002202', '金风科技'], ['sh688349', '三一重能']]],
        ['mid', '电池组件', [['sh688223', '晶科能源'], ['sz002459', '晶澳科技']]],
        ['mid', '逆变器', [['sz300763', '锦浪科技'], ['sh688032', '禾迈股份']]],
        ['down', '电站运营', [['sh600905', '三峡能源'], ['sz000591', '太阳能']]],
        ['down', '海风海缆', [['sh603606', '东方电缆'], ['sz002498', '汉缆股份']]]
      ],
      edges: [[0, 2], [2, 3], [3, 4], [1, 5], [5, 4]] },
    { id: 'smart-car', name: '智能汽车', color: '#0eb8c9', segCount: 31, stockCount: 268,
      desc: '座舱 / 雷达 → 域控与底盘 → 整车，智能化渗透率提升驱动量价齐升',
      nodes: [
        ['up', '智能座舱', [['sz002906', '华阳集团'], ['sz300496', '中科创达']]],
        ['up', '激光雷达', [['sz300552', '万集科技'], ['sh688167', '炬光科技']]],
        ['mid', '域控制器', [['sz002920', '德赛西威'], ['sz300124', '汇川技术']]],
        ['mid', '线控底盘', [['sh601689', '拓普集团'], ['sz002472', '双环传动']]],
        ['down', '整车制造', [['sz002594', '比亚迪'], ['sh601127', '赛力斯']]],
        ['down', '汽车电子', [['sz300496', '中科创达'], ['sh603501', '韦尔股份']]]
      ],
      edges: [[0, 2], [1, 2], [2, 3], [3, 4], [2, 5]] },
    { id: 'humanoid', name: '人形机器人', color: '#e0404f', segCount: 24, stockCount: 148,
      desc: '减速器 / 丝杠 → 伺服与传感 → 整机集成，量产前夜的高弹性赛道',
      nodes: [
        ['up', '减速器', [['sh688017', '绿的谐波'], ['sz002472', '双环传动']]],
        ['up', '丝杠导轨', [['sh603662', '柯力传感'], ['sz300124', '汇川技术']]],
        ['mid', '伺服系统', [['sz300124', '汇川技术'], ['sh688320', '禾川科技']]],
        ['mid', '传感器', [['sz002338', '奥普光电'], ['sh688017', '绿的谐波']]],
        ['down', '整机本体', [['sh603728', '鸣志电器'], ['sz002031', '巨轮智能']]],
        ['down', '集成应用', [['sz002031', '巨轮智能'], ['sz002527', '新时达']]]
      ],
      edges: [[0, 2], [1, 2], [2, 4], [3, 4], [4, 5]] },
    { id: 'pharma', name: '创新药医械', color: '#c9971c', segCount: 39, stockCount: 342,
      desc: 'CXO / 原料药 → 创新药与器械 → 服务与流通，政策与出海双逻辑',
      nodes: [
        ['up', 'CXO', [['sh603259', '药明康德'], ['sz300759', '康龙化成']]],
        ['up', '特色原料药', [['sz000739', '普洛药业'], ['sz002332', '仙琚制药']]],
        ['mid', '创新药', [['sh600276', '恒瑞医药'], ['sh688180', '君实生物']]],
        ['mid', '医疗器械', [['sz300760', '迈瑞医疗'], ['sz300633', '开立医疗']]],
        ['down', '医疗服务', [['sz300015', '爱尔眼科'], ['sh600763', '通策医疗']]],
        ['down', '商业流通', [['sh600511', '国药股份'], ['sh601607', '上海医药']]]
      ],
      edges: [[0, 2], [1, 2], [2, 4], [3, 4], [2, 3], [4, 5]] },
    { id: 'metals', name: '有色周期', color: '#a06a37', segCount: 26, stockCount: 196,
      desc: '工业金属 / 贵金属 → 稀土新材料 → 电池金属，受益于全球再通胀交易',
      nodes: [
        ['up', '铜', [['sh600362', '江西铜业'], ['sz000630', '铜陵有色']]],
        ['up', '铝', [['sh601600', '中国铝业'], ['sz002532', '天山铝业']]],
        ['mid', '黄金', [['sh600547', '山东黄金'], ['sh601899', '紫金矿业']]],
        ['mid', '稀土', [['sh600111', '北方稀土'], ['sz000831', '中国稀土']]],
        ['down', '新材料', [['sh601137', '博威合金'], ['sh600114', '东睦股份']]],
        ['down', '电池金属', [['sz300618', '寒锐钴业'], ['sh600711', '盛屯矿业']]]
      ],
      edges: [[0, 4], [1, 4], [2, 4], [3, 4], [4, 5]] }
  ];

  Object.keys(QUOTE_META).forEach(function (c) { NAME_INDEX[c] = QUOTE_META[c].name; });
  CHAINS.forEach(function (ch) {
    ch.nodes.forEach(function (n) {
      n[2].forEach(function (s) { NAME_INDEX[s[0]] = s[1]; });
    });
  });
  var EXTRA_NAMES = { sz301018: '申菱环境', sz300383: '光环新网', sh688005: '容百科技', sz300073: '当升科技', sz002709: '天赐材料', sz300037: '新宙邦', sh688390: '固德威', sh605117: '德业股份', sz002074: '国轩高科', sh601633: '长城汽车', sh688126: '沪硅产业', sz300346: '南大光电', sh688347: '华虹公司', sh688521: '芯原股份', sh688187: '时代电气', sh688303: '大全能源', sz002202: '金风科技', sh688349: '三一重能', sh688223: '晶科能源', sz002459: '晶澳科技', sz300763: '锦浪科技', sh688032: '禾迈股份', sh600905: '三峡能源', sz000591: '太阳能', sh603606: '东方电缆', sz002498: '汉缆股份', sz002906: '华阳集团', sz300552: '万集科技', sh688167: '炬光科技', sh601689: '拓普集团', sz002472: '双环传动', sh688017: '绿的谐波', sh603662: '柯力传感', sh688320: '禾川科技', sz002338: '奥普光电', sh603728: '鸣志电器', sz002031: '巨轮智能', sz002527: '新时达', sz300759: '康龙化成', sz000739: '普洛药业', sz002332: '仙琚制药', sh688180: '君实生物', sz300760: '迈瑞医疗', sz300633: '开立医疗', sz300015: '爱尔眼科', sh600763: '通策医疗', sh600511: '国药股份', sh601607: '上海医药', sh600362: '江西铜业', sz000630: '铜陵有色', sz002532: '天山铝业', sz000831: '中国稀土', sh601137: '博威合金', sh600114: '东睦股份', sz300618: '寒锐钴业', sh600711: '盛屯矿业' };
  Object.keys(EXTRA_NAMES).forEach(function (c) { if (!NAME_INDEX[c]) NAME_INDEX[c] = EXTRA_NAMES[c]; });

  function quoteName(code) { return metaOf(code).name; }

  function chainDetail(ch) {
    var nodes = ch.nodes.map(function (n, i) {
      return {
        id: ch.id + '-n' + i, name: n[1], tier: n[0],
        stocks: n[2].map(function (s) {
          var q = mockQuoteOne(s[0], new Date());
          return { code: s[0], name: s[1], pct: q.pct, main_net: r2((rand01(s[0] + ':mn') - 0.58) * 12) };
        })
      };
    });
    var edges = ch.edges.map(function (e) {
      return { from: ch.id + '-n' + e[0], to: ch.id + '-n' + e[1], note: '供需传导' };
    });
    return { id: ch.id, name: ch.name, nodes: nodes, edges: edges };
  }

  /* ================= 演示数据 · 市场 ================= */
  var WIDTH = { up: 1682, down: 3298, flat: 120, limit_up: 38, limit_down: 12, blown: 21, blown_rate: 35.6, amount: 10423, amount_prev: 10209, amount_chg_pct: 2.1, days_over_1w: 3, main_net: -42.6, median_pct: -0.68, sectors_top: [{ name: '化学制品', main_net: 52.3 }, { name: '通信设备', main_net: 48.6 }, { name: '半导体', main_net: 42.1 }], sectors_bottom: [{ name: '光伏组件', main_net: -24.3 }, { name: '房地产', main_net: -21.6 }, { name: '证券', main_net: -18.6 }] };
  var SENTIMENT = {
    score: 32, label: '冰点', delta_prev: -3.0, concentration: 4,
    snap: { at: '14:44', d_score: -3, d_net: -35.45, d_blown: 6.2 },
    ladder: '4 板 1 家 · 3 板 2 家 · 2 板 5 家 · 首板 21 家',
    alerts: [
      { type: '炸板率偏高', text: '炸板率 35.6%，高于 30% 警戒线，追高与打板的容错率明显下降。' },
      { type: '跌停扩散', text: '跌停家数 12 家（较昨日 +5），负反馈集中在高位补跌与业绩不及预期方向。' },
      { type: '资金结构背离', text: '主力净流出 42.6 亿，中小单净流入承接 18.2 亿，大单撤离、散户接力的结构不利。' }
    ]
  };
  var SECTORS_INDUSTRY = [
    { name: '化学制品', code: 'BK0538', pct: 3.84, main_net: 52.3, leader: { name: '万华化学', pct: 6.24 } },
    { name: '通信设备', code: 'BK0448', pct: 3.12, main_net: 48.6, leader: { name: '中际旭创', pct: 8.42 } },
    { name: '半导体', code: 'BK0459', pct: 2.86, main_net: 42.1, leader: { name: '寒武纪', pct: 6.81 } },
    { name: '光学光电子', code: 'BK0457', pct: 2.41, main_net: 36.8, leader: { name: '京东方A', pct: 5.12 } },
    { name: '汽车零部件', code: 'BK0481', pct: 1.92, main_net: 24.3, leader: { name: '赛力斯', pct: 4.85 } },
    { name: '电池', code: 'BK1033', pct: 1.55, main_net: 18.4, leader: { name: '宁德时代', pct: 2.31 } },
    { name: '软件开发', code: 'BK0737', pct: 1.12, main_net: 12.6, leader: { name: '科大讯飞', pct: 3.42 } },
    { name: '医疗器械', code: 'BK0726', pct: 0.86, main_net: 8.2, leader: { name: '迈瑞医疗', pct: 2.14 } },
    { name: '银行', code: 'BK0475', pct: 0.32, main_net: 6.4, leader: { name: '招商银行', pct: 0.82 } },
    { name: '白酒', code: 'BK0896', pct: -0.45, main_net: -8.6, leader: { name: '贵州茅台', pct: 0.83 } },
    { name: '房地产', code: 'BK0451', pct: -1.86, main_net: -15.2, leader: { name: '万科A', pct: -2.41 } },
    { name: '证券', code: 'BK0473', pct: -2.12, main_net: -22.8, leader: { name: '东方财富', pct: -3.12 } }
  ];
  var SECTORS_CONCEPT = [
    { name: 'CPO 概念', code: 'BK1188', pct: 5.42, main_net: 68.4, leader: { name: '中际旭创', pct: 8.42 } },
    { name: 'AI 算力租赁', code: 'BK1201', pct: 4.68, main_net: 54.2, leader: { name: '光环新网', pct: 9.98 } },
    { name: '液冷服务器', code: 'BK1192', pct: 4.12, main_net: 38.6, leader: { name: '英维克', pct: 7.21 } },
    { name: '先进封装', code: 'BK1166', pct: 3.62, main_net: 32.4, leader: { name: '华天科技', pct: 5.62 } },
    { name: '机器人执行器', code: 'BK1177', pct: 3.10, main_net: 26.8, leader: { name: '绿的谐波', pct: 6.42 } },
    { name: '固态电池', code: 'BK1189', pct: 2.84, main_net: 21.3, leader: { name: '赣锋锂业', pct: 4.21 } },
    { name: '创新药', code: 'BK1044', pct: 2.12, main_net: 16.8, leader: { name: '恒瑞医药', pct: 3.44 } },
    { name: '稀土永磁', code: 'BK0578', pct: 1.68, main_net: 12.4, leader: { name: '北方稀土', pct: 3.82 } },
    { name: '黄金概念', code: 'BK0547', pct: 1.24, main_net: 9.8, leader: { name: '山东黄金', pct: 2.61 } },
    { name: '光伏一体化', code: 'BK1089', pct: -1.42, main_net: -18.6, leader: { name: '通威股份', pct: -2.44 } }
  ];
  var NEWS = [
    { time: '14:58', title: '两市成交额连续第三日突破万亿，但主力资金净流出扩大至 42.6 亿', source: '财联社', url: '#' },
    { time: '14:46', title: '光模块板块午后异动，中际旭创再创历史新高，CPO 概念全线走强', source: '证券时报', url: '#' },
    { time: '14:32', title: '央行开展 2000 亿元 7 天期逆回购操作，净投放 800 亿元', source: '央行官网', url: '#' },
    { time: '14:10', title: '国家数据局：加快算力基础设施布局，推动智能算力占比提升至 35%', source: '新华社', url: '#' },
    { time: '13:52', title: '两市跌停家数增至 12 家，高位股补跌现象蔓延，注意短线情绪退潮', source: '蓝鲸财经', url: '#' },
    { time: '13:20', title: '半导体设备招标数据超预期，机构上调国产设备厂商 2027 年盈利预测', source: '中证报', url: '#' },
    { time: '11:30', title: '沪指半日跌 0.42%，创业板指涨 0.53%，算力与液冷方向逆势活跃', source: '东方财富', url: '#' },
    { time: '10:15', title: '北向资金半日净卖出 28.4 亿元，白酒与银行板块遭减持', source: 'Wind', url: '#' },
    { time: '09:45', title: '9 月 CPI 同比 +0.6%，PPI 同比 -1.8%，机构称价格端仍在磨底', source: '统计局', url: '#' },
    { time: '09:25', title: '集合竞价：三大指数小幅低开，算力租赁、CPO 高开超 3%', source: '同花顺', url: '#' }
  ];

  /* ================= 演示数据 · 雷达 ================= */
  function buildAuctionSeries() {
    var names = [['上证', 3342.1], ['沪A', 3490.5], ['深证', 10845.2], ['创业板', 2158.3], ['科创50', 1024.6]];
    var times = [];
    var t = new Date(2026, 11, 8, 9, 15, 0);
    for (var i = 0; i < 21; i++) {
      times.push(fmtHM(t));
      t.setSeconds(t.getSeconds() + 30);
    }
    return names.map(function (nm) {
      var rnd = mulberry32(hashSeed('auction:' + nm[0]));
      var start = -0.55 + (rnd() - 0.5) * 0.3;
      var end = (nm[0] === '创业板' || nm[0] === '科创50') ? 0.35 : -0.18;
      var v = start, pts = [];
      for (var i = 0; i < times.length; i++) {
        var target = start + (end - start) * (i / (times.length - 1));
        v = target + (rnd() - 0.5) * 0.12;
        pts.push({ t: times[i], v: r2(nm[1] * (1 + v / 100)) });
      }
      return { name: nm[0], points: pts };
    });
  }
  var AUCTION_SERIES = buildAuctionSeries();
  var AUCTION_BUCKETS = [
    { label: '涨停', count: 38, tone: 'up' }, { label: '涨5-7%', count: 64, tone: 'up' },
    { label: '涨3-5%', count: 132, tone: 'up' }, { label: '涨0-3%', count: 1448, tone: 'up' },
    { label: '平', count: 120, tone: 'flat' }, { label: '跌0-3%', count: 2564, tone: 'down' },
    { label: '跌3-5%', count: 468, tone: 'down' }, { label: '跌5-7%', count: 154, tone: 'down' },
    { label: '跌停', count: 12, tone: 'down' }
  ];
  var AUCTION_AI = {
    sentiment: '分歧',
    resonance: [
      { name: '化学制品', score: 100, breadth: 86, focus: 92, strong: 12 },
      { name: '通信设备', score: 100, breadth: 82, focus: 95, strong: 9 },
      { name: '半导体', score: 96, breadth: 78, focus: 88, strong: 8 },
      { name: '汽车零部件', score: 88, breadth: 71, focus: 80, strong: 6 },
      { name: '医疗器械', score: 82, breadth: 64, focus: 75, strong: 4 },
      { name: '白酒', score: 55, breadth: 42, focus: 51, strong: 1 }
    ],
    sufficiency: 86
  };
  var INTRADAY = [
    { code: 'sz300308', name: '中际旭创', pct: 8.42, vol_ratio: 2.86, event: '封板', time: '14:52:10' },
    { code: 'sh688256', name: '寒武纪', pct: 6.81, vol_ratio: 2.12, event: '急拉', time: '14:48:32' },
    { code: 'sz300502', name: '新易盛', pct: 7.35, vol_ratio: 2.54, event: '封板', time: '14:41:05' },
    { code: 'sz002185', name: '华天科技', pct: -2.33, vol_ratio: 3.18, event: '跳水', time: '14:36:44' },
    { code: 'sh601127', name: '赛力斯', pct: 4.85, vol_ratio: 1.92, event: '急拉', time: '14:30:18' },
    { code: 'sz002837', name: '英维克', pct: 7.21, vol_ratio: 2.75, event: '封板', time: '14:22:51' },
    { code: 'sh600438', name: '通威股份', pct: -2.44, vol_ratio: 1.66, event: '跳水', time: '14:15:09' },
    { code: 'sh688981', name: '中芯国际', pct: 0.98, vol_ratio: 1.42, event: '炸板', time: '14:08:37' },
    { code: 'sz300750', name: '宁德时代', pct: -1.26, vol_ratio: 1.18, event: '跳水', time: '13:55:20' },
    { code: 'sh603259', name: '药明康德', pct: 3.05, vol_ratio: 1.88, event: '急拉', time: '13:47:02' },
    { code: 'sh601899', name: '紫金矿业', pct: 1.17, vol_ratio: 1.35, event: '封板', time: '13:38:46' },
    { code: 'sz002594', name: '比亚迪', pct: -0.62, vol_ratio: 0.96, event: '炸板', time: '13:26:11' }
  ];
  var FACTORS = [
    { code: 'sz300308', name: '中际旭创', factor: '动量因子', signal: '强', value: '+2.86σ', score: 96 },
    { code: 'sh688256', name: '寒武纪', factor: '动量因子', signal: '强', value: '+2.41σ', score: 93 },
    { code: 'sz300502', name: '新易盛', factor: '动量因子', signal: '强', value: '+2.28σ', score: 91 },
    { code: 'sz002837', name: '英维克', factor: '量价因子', signal: '强', value: '+2.12σ', score: 88 },
    { code: 'sh601127', name: '赛力斯', factor: '量价因子', signal: '中', value: '+1.86σ', score: 82 },
    { code: 'sh688981', name: '中芯国际', factor: '资金因子', signal: '中', value: '+1.64σ', score: 79 },
    { code: 'sh603259', name: '药明康德', factor: '资金因子', signal: '中', value: '+1.42σ', score: 76 },
    { code: 'sh601899', name: '紫金矿业', factor: '红利因子', signal: '中', value: '+1.28σ', score: 74 },
    { code: 'sh600547', name: '山东黄金', factor: '红利因子', signal: '中', value: '+1.12σ', score: 71 },
    { code: 'sz300750', name: '宁德时代', factor: '质量因子', signal: '弱', value: '-0.42σ', score: 48 },
    { code: 'sz002185', name: '华天科技', factor: '反转因子', signal: '弱', value: '-1.26σ', score: 42 },
    { code: 'sh600438', name: '通威股份', factor: '反转因子', signal: '弱', value: '-1.48σ', score: 38 }
  ];

  /* ================= 演示数据 · 宏观 / 基金 ================= */
  var MACRO_CARDS = [
    { key: 'a50', name: '富时 A50 期货', value: 13425.0, pct: 0.42, unit: '', time: '14:58', source: 'SINA' },
    { key: 'nq', name: '纳指期货', value: 21468.5, pct: 0.18, unit: '', time: '14:58', source: 'SINA' },
    { key: 'hsi', name: '恒生指数', value: 24318.9, pct: -0.34, unit: '', time: '16:08', source: 'SINA' },
    { key: 'cnh', name: 'USD/CNH', value: 7.2841, pct: 0.05, unit: '', time: '23:59', source: 'SINA' },
    { key: 'dxy', name: '美元指数', value: 104.86, pct: -0.12, unit: '', time: '23:59', source: 'SINA' },
    { key: 'gold_l', name: '伦敦金现', value: 2684.4, pct: 0.56, unit: '美元/盎司', time: '23:59', source: 'SINA' },
    { key: 'gold_s', name: '上金所 Au99.99', value: 618.35, pct: 0.48, unit: '元/克', time: '15:30', source: 'SGE' },
    { key: 'brent', name: '布伦特原油', value: 74.28, pct: -0.86, unit: '美元/桶', time: '23:59', source: 'SINA' }
  ];
  /* 真实序列占位：后端 /api/macro 会带 series_amount / series_gold（两市成交额、黄金ETF 日K） */
  var MACRO_AMOUNT = [
    { date: '11-24', v: 15210 }, { date: '11-25', v: 14860 }, { date: '11-26', v: 15720 },
    { date: '11-27', v: 16040 }, { date: '11-30', v: 15380 }, { date: '12-01', v: 14920 },
    { date: '12-02', v: 15610 }, { date: '12-03', v: 15743 }, { date: '12-04', v: 16280 },
    { date: '12-05', v: 15490 }, { date: '12-07', v: 15060 }, { date: '12-08', v: 15577 }
  ];
  var MACRO_GOLD = [
    { date: '11-12', v: 7.246 }, { date: '11-13', v: 7.318 }, { date: '11-16', v: 7.392 },
    { date: '11-17', v: 7.344 }, { date: '11-18', v: 7.415 }, { date: '11-19', v: 7.468 },
    { date: '11-20', v: 7.503 }, { date: '11-23', v: 7.442 }, { date: '11-24', v: 7.411 },
    { date: '11-25', v: 7.348 }, { date: '11-26', v: 7.499 }, { date: '11-27', v: 7.428 },
    { date: '11-30', v: 7.663 }, { date: '12-01', v: 7.702 }, { date: '12-02', v: 7.648 },
    { date: '12-03', v: 7.715 }, { date: '12-04', v: 7.688 }, { date: '12-05', v: 7.742 },
    { date: '12-07', v: 7.663 }, { date: '12-08', v: 7.701 }
  ];
  var MACRO_GLOBAL = [
    { name: '道琼斯', value: 44810.2, pct: 0.34, type: '指数', market: 'US', closed: false },
    { name: '纳斯达克', value: 19218.6, pct: 0.61, type: '指数', market: 'US', closed: false },
    { name: '标普 500', value: 6074.3, pct: 0.42, type: '指数', market: 'US', closed: false },
    { name: '纳指期货', value: 21468.5, pct: 0.18, type: '期货连续', market: 'US', closed: false },
    { name: '日经 225', value: 39620.4, pct: -0.28, type: '指数', market: 'JP', closed: false },
    { name: '韩国 KOSPI', value: 2518.4, pct: 0.11, type: '指数', market: 'KR', closed: false },
    { name: '德国 DAX', value: 20345.6, pct: -0.15, type: '指数', market: 'EU', closed: false },
    { name: '富时 100', value: 8321.2, pct: 0.08, type: '指数', market: 'UK', closed: false },
    { name: '法国 CAC40', value: 7584.9, pct: -0.22, type: '指数', market: 'EU', closed: false },
    { name: '恒生指数', value: 24318.9, pct: -0.34, type: '指数', market: 'HK', closed: false },
    { name: '恒生科技', value: 5412.8, pct: -0.71, type: '指数', market: 'HK', closed: false },
    { name: '富时 A50 期货', value: 13425.0, pct: 0.42, type: '期货连续', market: 'SG', closed: false }
  ];
  var FUND_OVERVIEW = {
    etf: { amount: 1286.4, avg_pct: 0.42, count: 842, up: 520, down: 268, flat: 54 },
    otc: { total: 18236, disclosed: 17024, coverage: 93.35 },
    categories: [
      { name: 'ETF', count: 842 }, { name: 'LOF', count: 313 }, { name: '场外公募', count: 18236 },
      { name: '指数型', count: 1128 }, { name: '混合型', count: 6214 }
    ],
    bond: { weather: '晴 · 72 分', src: '演示数据（真实接口需中债登 / 银行间口径）', rows: [
      { k: '10Y 国债收益率', v: '1.68%' }, { k: 'DR007', v: '1.52%' },
      { k: '股债性价比 ERP', v: '5.72%', cls: 'up' }, { k: '天气评分', v: '72 / 100 · 晴' }
    ] }
  };
  var FUND_HOT_ETF = [
    { code: '510300', name: '沪深300ETF', type: 'ETF', pct: 0.52, y1: 18.6, rank: 72, scale: 1286.4 },
    { code: '512480', name: '半导体ETF', type: 'ETF', pct: 2.86, y1: 42.1, rank: 91, scale: 268.6 },
    { code: '515790', name: '光伏ETF', type: 'ETF', pct: -1.12, y1: -8.4, rank: 22, scale: 132.8 },
    { code: '513100', name: '纳指ETF', type: 'ETF', pct: 0.74, y1: 26.4, rank: 84, scale: 186.2 },
    { code: '512880', name: '证券ETF', type: 'ETF', pct: -1.86, y1: 4.2, rank: 46, scale: 342.1 },
    { code: '159995', name: '芯片ETF', type: 'ETF', pct: 2.42, y1: 38.6, rank: 88, scale: 198.4 },
    { code: '518880', name: '黄金ETF', type: 'ETF', pct: 0.68, y1: 22.8, rank: 79, scale: 156.7 },
    { code: '512690', name: '酒ETF', type: 'ETF', pct: -0.92, y1: -12.6, rank: 18, scale: 88.4 },
    { code: '159915', name: '创业板ETF', type: 'ETF', pct: 0.61, y1: 12.4, rank: 64, scale: 128.9 },
    { code: '560010', name: '中证A500ETF', type: 'ETF', pct: 0.34, y1: 6.8, rank: 55, scale: 96.2 }
  ];
  var FUND_HOT_OTC = [
    { code: '110011', name: '易方达中小盘混合', type: '场外', pct: 0.85, y1: 21.4, rank: 82, scale: 268.9 },
    { code: '161725', name: '招商中证白酒指数', type: '场外', pct: -0.62, y1: -9.8, rank: 24, scale: 412.6 },
    { code: '005827', name: '易方达蓝筹精选', type: '场外', pct: 1.12, y1: 16.8, rank: 76, scale: 388.2 },
    { code: '003096', name: '中欧医疗健康', type: '场外', pct: 1.86, y1: 25.6, rank: 87, scale: 246.4 },
    { code: '000834', name: '大成高新技术', type: '场外', pct: 0.42, y1: 12.8, rank: 66, scale: 88.6 },
    { code: '519674', name: '银河创新成长', type: '场外', pct: 2.24, y1: 34.2, rank: 92, scale: 96.8 },
    { code: '001938', name: '中欧时代先锋', type: '场外', pct: 0.66, y1: 14.6, rank: 69, scale: 118.2 },
    { code: '270002', name: '广发稳健增长', type: '场外', pct: 0.18, y1: 8.2, rank: 58, scale: 142.6 }
  ];

  /* ================= 演示数据 · 交易日历 ================= */
  function mockCalendar(monthStr) {
    var now = new Date();
    var m = monthStr && /^\d{4}-\d{2}$/.test(monthStr) ? monthStr : (now.getFullYear() + '-' + pad(now.getMonth() + 1));
    var y = parseInt(m.slice(0, 4), 10), mo = parseInt(m.slice(5, 7), 10);
    var daysInMonth = new Date(y, mo, 0).getDate();
    var days = [];
    var stats = { trading: 0, off: 0, up: 0, down: 0, sumPct: 0, sumAmt: 0 };
    for (var d = 1; d <= daysInMonth; d++) {
      var dt = new Date(y, mo - 1, d);
      var wd = dt.getDay();
      var trading = wd !== 0 && wd !== 6;
      var seeded = rand01(m + ':' + d);
      var pct = trading ? r2((seeded - 0.48) * 3.2) : null;
      var amount = trading ? r2(7800 + seeded * 4200) : null;
      var events = [];
      if (trading) {
        stats.trading++; stats.sumPct += pct; stats.sumAmt += amount;
        if (pct > 0) stats.up++; else stats.down++;
        if (d % 4 === 1) events.push({ kind: '成交', text: '尾盘成交额放大，注意收盘竞价' });
        if (d % 6 === 2) events.push({ kind: '信号', text: '综合共振策略触发 3 只标的' });
        if (d % 5 === 0) events.push({ kind: 'AI复盘', text: '当日 AI 复盘已生成' });
        if (d % 7 === 3) events.push({ kind: '财经事件', text: '央行公开市场操作 / 宏观数据窗口' });
        if (d % 8 === 5) events.push({ kind: '重要快讯', text: '盘中重要快讯 2 条' });
        if (d % 9 === 1) events.push({ kind: '日志', text: '交易日志已记录 2 笔操作' });
      } else {
        stats.off++;
      }
      days.push({ date: m + '-' + pad(d), is_trading: trading, pct: pct, amount: amount, events: events });
    }
    stats.month_pct = r2(stats.sumPct);
    stats.avg_amount = r2(stats.sumAmt / Math.max(1, stats.trading));
    return { month: m, days: days, stats: stats };
  }

  /* ================= 演示数据 · 信号 / 自选 / 组合 ================= */
  var SIGNALS = [
    { key: 'resonance', name: '综合共振', desc: '资金承接 × 主线共振 × 动量确认 三重打分', triggers: [
      { code: 'sz300308', reason: '六维评分 86 · CPO 主线共振 · 量比 2.8', time: '14:32', strength: 'A' },
      { code: 'sh688981', reason: '先进制程扩产逻辑 · 主力连续 3 日净流入', time: '13:58', strength: 'B' },
      { code: 'sz002837', reason: '液冷服务器放量突破 · 板块 5 日广度 78%', time: '11:12', strength: 'B' }
    ]},
    { key: 'breakout', name: '趋势突破', desc: '20 日新高突破 + 量能确认，顺大势而为', triggers: [
      { code: 'sh601127', reason: '突破 92 元平台 · 量能放大 1.9 倍', time: '10:36', strength: 'A' },
      { code: 'sh601899', reason: '突破年线压制 · 黄金板块共振', time: '14:05', strength: 'B' }
    ]},
    { key: 'dip', name: '回调低吸', desc: '上升趋势回踩 20 日线不破，缩量即机会', triggers: [
      { code: 'sh600036', reason: '回踩 20 日线缩量企稳 · 股息率 5.2%', time: '11:02', strength: 'B' },
      { code: 'sz000858', reason: '回踩 120 日线 · 机构底仓成本附近', time: '14:21', strength: 'B' }
    ]},
    { key: 'rebound', name: '超跌反弹', desc: '超跌 + 底背离 + 情绪修复窗口，快进快出', triggers: [
      { code: 'sh603259', reason: '20 日跌幅 -18% 后底背离 · 今日放量反包', time: '13:47', strength: 'A' },
      { code: 'sh688256', reason: '连续 3 日缩量止跌 · 科创情绪回暖', time: '14:50', strength: 'C' }
    ]},
    { key: 'risk', name: '持仓风控', desc: '持仓触达移动止盈 / 破位止损阈值，强制提示', triggers: [
      { code: 'sz300750', reason: '跌破 20 日线，触发移动止盈 · 建议减仓 1/3', time: '10:18', strength: '警示' },
      { code: 'sz002594', reason: 'MACD 高位死叉 · 量价背离持续 4 日', time: '14:44', strength: '警示' }
    ]}
  ];
  function signalsEnriched() {
    return SIGNALS.map(function (s) {
      return {
        key: s.key, name: s.name, desc: s.desc,
        triggers: s.triggers.map(function (t) {
          var q = mockQuoteOne(t.code, new Date());
          return { code: t.code, name: q.name, price: q.price, pct: q.pct, reason: t.reason, time: t.time, strength: t.strength };
        })
      };
    });
  }

  var DEFAULT_WATCHLIST = [
    { id: 1, code: 'sz300750', group: '核心票', since: 228.5, added_at: '2026-11-12' },
    { id: 2, code: 'sh600519', group: '核心票', since: 1360.0, added_at: '2026-10-28' },
    { id: 3, code: 'sz002185', group: '观察中', since: 9.2, added_at: '2026-11-30' },
    { id: 4, code: 'sh688981', group: '观察中', since: 72.4, added_at: '2026-11-21' },
    { id: 5, code: 'sz300308', group: '观察中', since: 126.8, added_at: '2026-11-18' }
  ];
  function watchlistData() {
    var list = store.get('bh_m_watchlist', DEFAULT_WATCHLIST);
    var qs = {};
    mockQuoteList(list.map(function (i) { return i.code; }), new Date()).forEach(function (q) { qs[q.code] = q; });
    return list.map(function (it) {
      var q = qs[it.code];
      return {
        id: it.id, code: it.code, name: q.name, group: it.group,
        since_price: it.since, price: q.price, pct: q.pct,
        since_pct: r2((q.price / it.since - 1) * 100), added_at: it.added_at
      };
    });
  }

  var DEFAULT_PORTFOLIO = {
    cash: 86420,
    groups: [
      { name: '核心持仓', positions: [
        { code: 'sz300750', qty: 200, cost: 228.5 },
        { code: 'sh600519', qty: 20, cost: 1350.0 }
      ]},
      { name: '卫星仓', positions: [
        { code: 'sz300308', qty: 300, cost: 126.8 },
        { code: 'sz002185', qty: 2000, cost: 8.6 }
      ]}
    ]
  };
  function portfolioData() {
    var p = store.get('bh_m_portfolio', DEFAULT_PORTFOLIO);
    var codes = [];
    p.groups.forEach(function (g) { g.positions.forEach(function (x) { codes.push(x.code); }); });
    var qs = {};
    mockQuoteList(codes, new Date()).forEach(function (q) { qs[q.code] = q; });
    return {
      cash: p.cash,
      groups: p.groups.map(function (g) {
        return {
          name: g.name,
          positions: g.positions.map(function (pos) {
            var q = qs[pos.code] || mockQuoteOne(pos.code, new Date());
            var value = q.price * pos.qty;
            return {
              code: pos.code, name: q.name, qty: pos.qty, cost: pos.cost,
              price: q.price, pct: q.pct, value: r2(value),
              pnl: r2(value - pos.cost * pos.qty), pnl_pct: r2((q.price / pos.cost - 1) * 100)
            };
          })
        };
      })
    };
  }

  /* ================= 演示数据 · 社区 / AI 配置 ================= */
  var DEFAULT_POSTS = [
    { id: 1006, author: '韭菜自救指南', avatar: 'a2', tag: '盘后复盘', sentiment: 'bear', content: '今天又追高被埋了，写下来提醒自己：情绪冰点期不做加速板、不打板，只做确定性低吸。共勉。', likes: 33, comments: 9, shares: 2, collected: 5, liked: false, saved: false, excluded: true, time: '12-08 15:02', followed: false, poll: null },
    { id: 1005, author: '量化小透明', avatar: 'a5', tag: '图文复盘', sentiment: 'bull', content: '半导体设备招标数据出来之后，北方华创和中微的订单能见度明显抬升。附一张我跟踪的招标金额趋势图（演示数据）。', likes: 41, comments: 12, shares: 3, collected: 9, liked: false, saved: false, image: true, time: '12-08 14:48', followed: false, poll: null },
    { id: 1004, author: '北向观察员', avatar: 'a4', tag: '投票', sentiment: 'neutral', content: '光伏产业链连续两周缩量反弹，硅料价格止跌。你觉得这轮是底部反转还是下跌中继？', likes: 52, comments: 18, shares: 6, collected: 12, liked: false, saved: false, time: '12-08 14:26', followed: true, poll: { options: [{ text: '底部反转，先加仓', votes: 268 }, { text: '下跌中继，再等等', votes: 412 }, { text: '看不懂，纯看戏', votes: 156 }] } },
    { id: 1003, author: '守拙先生', avatar: 'a3', tag: '交易计划', sentiment: 'bull', content: '$宁德时代 回踩 240 一线分批接回一成仓，跌破 232 无条件止损；上方 260 附近先减半。仓位不重，错了也不伤筋动骨。', likes: 74, comments: 21, shares: 5, collected: 28, liked: false, saved: false, time: '12-08 13:58', followed: true, poll: null },
    { id: 1002, author: '冷面判官', avatar: 'a2', tag: '盘后复盘', sentiment: 'bear', content: '今天的盘面像极了退潮第二天：炸板率 35.6%，跌停扩散到 12 家，连板高度 4 板却没有人接力。仓位建议压到三成以下，等一次缩量十字星再谈企稳。', likes: 96, comments: 34, shares: 11, collected: 42, liked: true, saved: true, time: '12-08 14:05', followed: false, poll: null },
    { id: 1001, author: '短线猎手_阿凯', avatar: 'a1', tag: '个股逻辑', sentiment: 'bull', content: '$中际旭创 三季报后再看逻辑：800G 上量叠加 1.6T 送样，明年北美云资本开支指引不降反升。今天放量新高，中线继续持有，短线 5 日线不破不动。', likes: 128, comments: 24, shares: 8, collected: 36, liked: false, saved: false, time: '12-08 14:32', followed: true, poll: null }
  ];
  var DEFAULT_AI_CONFIGS = [
    { id: 'cfg-deepseek', label: 'DeepSeek 官方', provider: 'deepseek', base_url: 'https://api.deepseek.com/v1', api_key_masked: 'sk-****8f2a', model: 'deepseek-chat', temperature: 0.4, enabled: true },
    { id: 'cfg-ollama', label: '本地 Ollama', provider: 'ollama', base_url: 'http://127.0.0.1:11434/v1', api_key_masked: '', model: 'qwen2.5:14b', temperature: 0.3, enabled: false }
  ];

  var btTasks = {};
  function makeBacktestReport(strategy) {
    var rnd = mulberry32(hashSeed('bt:' + strategy));
    var nav = [], bench = [], dd = [];
    var a = 100, b = 100, peak = 100;
    for (var i = 0; i < 60; i++) {
      a *= 1 + (rnd() - 0.462) * 0.014;
      b *= 1 + (rnd() - 0.484) * 0.011;
      peak = Math.max(peak, a);
      nav.push(r2(a)); bench.push(r2(b)); dd.push(r2((a / peak - 1) * 100));
    }
    var dates = lastTradingDates(60);
    var total = r2(nav[59] - 100);
    return {
      nav_labels: dates,
      nav: nav, benchmark: bench, drawdown: dd,
      stats: {
        total_return: total,
        annual_return: r2(total * 0.55),
        benchmark_return: r2(bench[59] - 100),
        max_drawdown: -12.4,
        win_rate: 58.3,
        sharpe: 1.42,
        trades: 42
      },
      trades: [
        { date: dates[42], code: 'sz300308', name: '中际旭创', side: '买入', price: 118.6, qty: 200, pnl: null },
        { date: dates[48], code: 'sz300308', name: '中际旭创', side: '卖出', price: 136.2, qty: 200, pnl: 3520 },
        { date: dates[50], code: 'sh601127', name: '赛力斯', side: '买入', price: 86.4, qty: 300, pnl: null },
        { date: dates[55], code: 'sh601127', name: '赛力斯', side: '卖出', price: 93.8, qty: 300, pnl: 2220 },
        { date: dates[57], code: 'sh688981', name: '中芯国际', side: '买入', price: 74.8, qty: 400, pnl: null }
      ]
    };
  }

  function mockAIAnswer(body) {
    body = body || {};
    var ref = body.ref || {};
    var type = ref.type || 'market';
    var code = ref.code || 'sz002185';
    var q, ind, flows, name;
    var tools = [];
    var now = new Date();
    if (type === 'stock') {
      q = mockQuoteOne(code, now);
      ind = mockIndicators(code);
      flows = mockFlow(code, 5);
      name = q.name;
      tools = [
        { tool: 'quote', args: { codes: [code] }, ms: 64 },
        { tool: 'kline', args: { code: code, days: 60 }, ms: 128 },
        { tool: 'indicators', args: { code: code, days: 60 }, ms: 22 },
        { tool: 'flow', args: { code: code, days: 5 }, ms: 214 },
        { tool: 'sector', args: { code: code }, ms: 96 },
        { tool: 'calendar', args: { date: 'today' }, ms: 3 }
      ];
      var mainSum = r2(flows.reduce(function (s, f) { return s + f.main; }, 0));
      var answer =
        '【结论】' + name + '（' + code + '）现价 ' + fmt.num(q.price) + ' 元（' + fmt.pct(q.pct) + '），短线处于「趋势尚在、动能转弱」的分歧阶段。综合评分 62/100，建议观察为主，不追高。\n\n' +
        '【关键依据】\n' +
        '1. 量价：今日成交 ' + fmt.amt(q.amount) + '，量比 ' + q.vol_ratio + '；股价位于 20 日区间 ' + ind.pos20 + '% 分位，未破 20 日线（' + fmt.num(ind.ma20) + '）。\n' +
        '2. 资金：近 5 日主力合计 ' + (mainSum >= 0 ? '+' : '') + mainSum + ' 亿，' + (mainSum >= 0 ? '承接尚可' : '以流出为主，反弹缺乏大单推动') + '。\n' +
        '3. 趋势：5 日涨跌 ' + fmt.pct(ind.chg5) + '，20 日涨跌 ' + fmt.pct(ind.chg20) + '，中线结构' + (ind.chg20 > 0 ? '仍偏多' : '已经走弱') + '。\n' +
        '4. 环境：今日市场情绪 32/100（冰点），全市场跌多涨少，个股独立行情难度较大。\n\n' +
        '【主要风险】\n- 大盘处于情绪冰点，炸板率偏高，短线容错率低；\n- 若主力资金连续 3 日净流出超 3 亿，结构会进一步恶化；\n- 板块内部出现高低切换时，该标的可能被动补跌。\n\n' +
        '【失效条件】\n- 收盘价跌破 20 日线 ' + fmt.num(ind.ma20) + ' 且次日不能收回，本判断失效；\n- 若放量突破 ' + fmt.num(ind.high20) + '（20 日高点），转为趋势进攻逻辑，可重新评估。\n\n' +
        '以上为基于公开行情数据的量化研究结论，不构成任何买卖建议。';
    } else {
      name = '全市场';
      tools = [
        { tool: 'index', args: { codes: ['sh000001', 'sz399001', 'sz399006'] }, ms: 58 },
        { tool: 'market_width', args: {}, ms: 41 },
        { tool: 'sectors', args: { type: 'industry', order: 'up', top: 5 }, ms: 132 },
        { tool: 'news', args: { limit: 8 }, ms: 260 },
        { tool: 'calendar', args: { date: 'today' }, ms: 3 }
      ];
      var answer2 =
        '【结论】大盘处于「缩量调整 + 情绪冰点」组合：情绪温度 ' + SENTIMENT.score + '/100（较昨日 ' + SENTIMENT.delta_prev + '），成交 ' + fmt.amt(WIDTH.amount) + '，涨跌比 ' + WIDTH.up + ' / ' + WIDTH.down + '，主力净流出 ' + Math.abs(WIDTH.main_net) + ' 亿。短线以防守为主，等待情绪修复信号。\n\n' +
        '【结构观察】\n' +
        '1. 强主线：算力（CPO / 液冷 / AI 服务器）资金集中度最高，化学制品、通信设备竞价共振评分 100；\n' +
        '2. 弱方向：证券、地产、光伏持续失血，跌停扩散说明负反馈尚未结束；\n' +
        '3. 高度：最高连板 4 板，梯队 ' + SENTIMENT.ladder + '，接力意愿一般。\n\n' +
        '【应对策略】\n- 仓位：建议 3 成以内，保留现金等待右侧信号；\n- 观察：情绪温度回到 45 以上、炸板率降到 25% 以下，再逐步提高仓位；\n- 回避：高位补跌股、缩量反抽的弱势板块。\n\n' +
        '【失效条件】\n- 若明日出现放量长阳（成交回到 1.3 万亿以上）且涨停家数超 60，则冰点判断失效。\n\n' +
        '以上为基于公开行情数据的量化研究结论，不构成任何投资建议。';
      q = null;
    }
    return {
      answer: type === 'stock' ? answer : answer2,
      tools_called: tools,
      disclaimer: 'AI 输出仅供研究，不构成投资建议。市场有风险，投资需谨慎。'
    };
  }

  /* ================= Mock 路由 ================= */
  function mockResolve(path, method, body) {
    var qi = path.indexOf('?');
    var p = qi > -1 ? path.slice(0, qi) : path;
    var params = new URLSearchParams(qi > -1 ? path.slice(qi + 1) : '');
    var m;

    if (p === '/api/quote') {
      return mockQuoteList(String(params.get('codes') || '').split(',').filter(Boolean));
    }
    if (p === '/api/kline') {
      var kd = parseInt(params.get('days'), 10) || 60;
      return mockKline(params.get('code') || 'sz002185', Math.min(240, kd));
    }
    if (p === '/api/indicators') return mockIndicators(params.get('code') || 'sz002185');
    if (p === '/api/flow') {
      var fd = parseInt(params.get('days'), 10) || 10;
      return mockFlow(params.get('code') || 'sz002185', Math.min(60, fd));
    }
    if (p === '/api/market/width') return WIDTH;
    if (p === '/api/market/sectors') {
      var list = params.get('type') === 'concept' ? SECTORS_CONCEPT : SECTORS_INDUSTRY;
      var order = params.get('order') || 'up';
      var top = parseInt(params.get('top'), 10) || 20;
      return list.slice().sort(function (a, b) {
        return order === 'flow' ? b.main_net - a.main_net : b.pct - a.pct;
      }).slice(0, top);
    }
    if (p === '/api/market/sentiment') return SENTIMENT;
    if (p === '/api/market/briefing') return {
      score: SENTIMENT.score, label: SENTIMENT.label, alerts: SENTIMENT.alerts, at: '15:00', source: 'rule-engine-demo',
      bullets: [
        { k: '盘面定调', t: '上证跌 1.24%、创业板跌 4.48%；指数收跌、亏钱效应主导。两市成交 10423 亿、较上日 +2.1%，连续 3 日破万亿。' },
        { k: '资金面', t: '全市场主力净流出 42.6 亿，上涨 1682 家 / 下跌 3298 家（涨停 38、跌停 12、炸板率 35.6%），情绪 冰点 32 分。' },
        { k: '持续主线', t: '「AI 算力」主力连续 5 日净流入（近5日累计 +186.4 亿，龙头 中际旭创 +8.42%）；「液冷」连续 3 日净流入（近5日累计 +42.1 亿）。' },
        { k: '承压回避', t: '行业「证券」-2.14%、主力 -18.6 亿；概念「光伏组件」-3.21%、主力 -24.3 亿。' },
        { k: '日内边际', t: '较 14:44 快照：情绪降温 3 分，主力净流出扩大 35.45 亿，炸板率上升 6.2 pct。' }
      ]
    };
    if (p === '/api/market/news') return NEWS.slice(0, parseInt(params.get('limit'), 10) || 30);
    if (p === '/api/calendar') return mockCalendar(params.get('month'));
    if (p === '/api/macro') return { cards: MACRO_CARDS, global: MACRO_GLOBAL, gaps: ['美元指数', '韩国 KOSPI', '德国 DAX', '英国富时100', '法国 CAC40'], series_amount: MACRO_AMOUNT, series_gold: MACRO_GOLD };
    if (p === '/api/fund/overview') return FUND_OVERVIEW;
    if (p === '/api/fund/hot') return params.get('type') === 'otc' ? FUND_HOT_OTC : FUND_HOT_ETF;
    if (p === '/api/fund/flow') {
      var fr = FUND_HOT_ETF.map(function (r, i) {
        return { code: r.code, name: r.name, pct: r.pct, amount: r.scale, net5: [25.55, 17.45, 15.09, 12.57, 3.65, 2.7, 2.2, 0.02, -0.19, -0.26, -21.9][i % 11], flow_src: 'sina(demo)', days: [] };
      }).sort(function (a, b) { return b.net5 - a.net5; });
      return {
        caliber: '演示口径：二级市场主力净流入 5 日合计（后端不可用时的内置样本）。',
        available: true, total_net5: +fr.reduce(function (a, r) { return a + r.net5; }, 0).toFixed(2),
        total_amount: +fr.reduce(function (a, r) { return a + r.amount; }, 0).toFixed(1), rows: fr
      };
    }
    if (p === '/api/radar/auction') {
      return {
        date: fmtDate(new Date()), series: AUCTION_SERIES, buckets: AUCTION_BUCKETS,
        up: WIDTH.up, down: WIDTH.down, flat: WIDTH.flat, ai: AUCTION_AI
      };
    }
    if (p === '/api/radar/intraday') return INTRADAY;
    if (p === '/api/radar/factors') return FACTORS;
    if (p === '/api/chain/list') {
      return CHAINS.map(function (ch) {
        return { id: ch.id, name: ch.name, tier_color: ch.color, segments: ch.segCount, stocks: ch.stockCount, desc: ch.desc };
      });
    }
    if (p === '/api/chain/search') {
      var qraw = String(params.get('q') || '').trim();
      var ql = qraw.toLowerCase();
      var chains = [], nodes = [], stocks = [];
      CHAINS.forEach(function (ch) {
        if (ch.name.indexOf(qraw) > -1) chains.push({ id: ch.id, name: ch.name, desc: ch.desc });
        ch.nodes.forEach(function (n) {
          if (n[1].indexOf(qraw) > -1) nodes.push({ chain_id: ch.id, chain_name: ch.name, name: n[1], tier: n[0] });
          n[2].forEach(function (s) {
            if (s[0] === ql || s[1].indexOf(qraw) > -1) {
              var q = mockQuoteOne(s[0], new Date());
              stocks.push({ code: s[0], name: s[1], pct: q.pct, chain_id: ch.id, node: n[1] });
            }
          });
        });
      });
      return { q: qraw, chains: chains, nodes: nodes, stocks: stocks.slice(0, 12) };
    }
    m = p.match(/^\/api\/chain\/([\w-]+)$/);
    if (m) {
      var hit = null;
      CHAINS.forEach(function (c) { if (c.id === m[1]) hit = c; });
      return hit ? chainDetail(hit) : MOCK_MISS;
    }
    if (p === '/api/signal/today') return signalsEnriched();
    if (p === '/api/backtest/run' && method === 'POST') {
      var tid = 'bt_' + Date.now().toString(36);
      btTasks[tid] = { count: 0, strategy: (body && body.strategy) || '综合共振' };
      return { task_id: tid };
    }
    m = p.match(/^\/api\/backtest\/task\/([\w-]+)$/);
    if (m) {
      var task = btTasks[m[1]];
      if (!task) return { status: 'failed', progress: 0 };
      task.count++;
      if (task.count >= 3) return { status: 'done', progress: 100, report: makeBacktestReport(task.strategy) };
      return { status: 'running', progress: Math.min(88, 18 + task.count * 24) };
    }
    if (p === '/api/watchlist') {
      var wl = store.get('bh_m_watchlist', DEFAULT_WATCHLIST);
      if (method === 'POST' && body) {
        var code = normalizeCode(body.code) || body.code;
        if (!code) return MOCK_MISS;
        if (!wl.some(function (x) { return x.code === code; })) {
          wl.push({
            id: Date.now(), code: code, group: body.group || '观察中',
            since: mockQuoteOne(code, new Date()).price, added_at: fmtDate(new Date())
          });
          store.set('bh_m_watchlist', wl);
        }
        return watchlistData();
      }
      if (method === 'DELETE') {
        var delCode = params.get('code') || (body && body.code);
        wl = wl.filter(function (x) { return x.code !== delCode; });
        store.set('bh_m_watchlist', wl);
        return watchlistData();
      }
      return watchlistData();
    }
    if (p === '/api/portfolio') {
      var pf = store.get('bh_m_portfolio', DEFAULT_PORTFOLIO);
      if (method === 'PUT' && body) {
        var grp = null;
        pf.groups.forEach(function (x) { if (x.name === body.group) grp = x; });
        if (!grp && body.action === 'add') {
          grp = { name: body.group || '默认分组', positions: [] };
          pf.groups.push(grp);
        }
        if (grp && body.action === 'add') {
          grp.positions.push({ code: normalizeCode(body.code) || body.code, qty: Number(body.qty) || 0, cost: Number(body.cost) || 0 });
        } else if (grp && body.action === 'delete') {
          grp.positions = grp.positions.filter(function (x) { return x.code !== body.code; });
        } else if (grp && body.action === 'update') {
          grp.positions.forEach(function (x) {
            if (x.code === body.code) { x.qty = Number(body.qty) || x.qty; x.cost = Number(body.cost) || x.cost; }
          });
        }
        store.set('bh_m_portfolio', pf);
      }
      return portfolioData();
    }
    if (p === '/api/community/posts') {
      var posts = store.get('bh_m_posts', DEFAULT_POSTS);
      if (method === 'POST' && body) {
        var np = {
          id: Date.now(), author: '我', avatar: 'a1',
          tag: body.tag || '个股逻辑', sentiment: body.sentiment || 'neutral',
          content: String(body.content || '').slice(0, 800),
          likes: 0, comments: 0, shares: 0, collected: 0,
          liked: false, saved: false, time: fmtDate(new Date()).slice(5) + ' ' + fmtHM(new Date()),
          followed: true, poll: body.poll || null
        };
        posts.unshift(np);
        store.set('bh_m_posts', posts);
        return np;
      }
      var tab = params.get('tab') || 'recommend';
      var out = posts.slice();
      if (tab === 'new') out.sort(function (a, b) { return b.id - a.id; });
      else if (tab === 'hot') out.sort(function (a, b) { return b.likes - a.likes; });
      else if (tab === 'follow') out = out.filter(function (x) { return x.followed; });
      return out;
    }
    m = p.match(/^\/api\/community\/posts\/(\d+)\/(like|comment)$/);
    if (m) {
      var posts2 = store.get('bh_m_posts', DEFAULT_POSTS);
      var post = null;
      posts2.forEach(function (x) { if (String(x.id) === m[1]) post = x; });
      if (!post) return MOCK_MISS;
      if (m[2] === 'like') {
        post.liked = !post.liked;
        post.likes += post.liked ? 1 : -1;
      } else {
        post.comments += 1;
      }
      store.set('bh_m_posts', posts2);
      return { id: post.id, likes: post.likes, liked: post.liked, comments: post.comments };
    }
    if (p === '/api/ai/config') {
      var cfgs = store.get('bh_m_ai_cfg', DEFAULT_AI_CONFIGS);
      if (method === 'PUT') {
        var arr = Array.isArray(body) ? body : ((body && body.configs) || []);
        store.set('bh_m_ai_cfg', arr);
        return arr.map(function (c) {
          return Object.assign({}, c, {
            api_key: undefined,
            api_key_masked: c.api_key ? ('****' + String(c.api_key).slice(-4)) : (c.api_key_masked || '')
          });
        });
      }
      return cfgs.map(function (c) { return Object.assign({}, c); });
    }
    if (p === '/api/ai/ask' && method === 'POST') return mockAIAnswer(body);
    return MOCK_MISS;
  }

  /* ================= 数字滚动 ================= */
  function roll(el, val, opt) {
    if (!el) return;
    opt = opt || {};
    var decimals = opt.decimals == null ? 2 : opt.decimals;
    var prefix = opt.prefix || '';
    var suffix = opt.suffix || '';
    var signed = !!opt.signed;
    var duration = opt.time == null ? 720 : opt.time;
    var from = el.__bhVal == null ? Number(val) : Number(el.__bhVal);
    el.__bhVal = Number(val);
    el.classList.add('roll');
    if (opt.colorUpDown) {
      el.classList.remove('up', 'down', 'flat');
      el.classList.add(val > 0 ? 'up' : (val < 0 ? 'down' : 'flat'));
    }
    function render(v) {
      var s = fmt.num(v, decimals);
      if (signed && v > 0) s = '+' + s;
      el.textContent = prefix + s + suffix;
    }
    if (!isFinite(val) || prefersReduced() || duration <= 0 || !isFinite(from) || from === Number(val)) {
      render(isFinite(val) ? val : 0);
      return;
    }
    var t0 = performance.now();
    function frame(t) {
      var p = Math.min(1, (t - t0) / duration);
      var e = 1 - Math.pow(1 - p, 3);
      render(from + (Number(val) - from) * e);
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* ================= Canvas 粒子背景 ================= */
  function particles(canvas) {
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    var color = 'rgba(90,160,255,.55)';
    function readColor() {
      try {
        var v = getComputedStyle(canvas).getPropertyValue('--particle').trim();
        if (v) color = v;
      } catch (e) {}
    }
    readColor();
    var w = 0, h = 0, dots = [], raf = 0;
    function resize() {
      var parent = canvas.parentElement || document.body;
      var rect = parent.getBoundingClientRect();
      w = Math.max(0, rect.width);
      h = Math.max(0, rect.height);
      var dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var count = Math.min(60, Math.max(16, Math.round(w * h / 28000)));
      dots = [];
      for (var i = 0; i < count; i++) {
        dots.push({
          x: Math.random() * w, y: Math.random() * h,
          vx: (Math.random() - 0.5) * 0.22, vy: -(0.1 + Math.random() * 0.3),
          r: 0.8 + Math.random() * 1.5, a: 0.1 + Math.random() * 0.4
        });
      }
    }
    function draw() {
      ctx.clearRect(0, 0, w, h);
      var i, j, p, d;
      for (i = 0; i < dots.length; i++) {
        p = dots[i];
        p.x += p.vx; p.y += p.vy;
        if (p.y < -8) { p.y = h + 8; p.x = Math.random() * w; }
        if (p.x < -8) p.x = w + 8;
        if (p.x > w + 8) p.x = -8;
        ctx.globalAlpha = p.a;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
        for (j = i + 1; j < dots.length; j++) {
          d = dots[j];
          var dx = p.x - d.x, dy = p.y - d.y;
          var dist = dx * dx + dy * dy;
          if (dist < 8100) {
            ctx.globalAlpha = (1 - dist / 8100) * 0.16;
            ctx.strokeStyle = color;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(d.x, d.y);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    }
    function loop() {
      draw();
      raf = requestAnimationFrame(loop);
    }
    resize();
    cancelAnimationFrame(canvas.__bhRaf || 0);
    if (prefersReduced()) {
      draw();
    } else {
      loop();
      canvas.__bhRaf = raf;
    }
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(debounce(resize, 120)).observe(canvas.parentElement || canvas);
    }
    bus.on('theme', readColor);
  }

  /* ================= Canvas 图表 (零依赖) ================= */
  var chartRegistry = [];
  function cssVar(name) {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); } catch (e) { return ''; }
  }
  function chartColors() {
    return {
      text: cssVar('--text-2') || '#5c6d88',
      label: cssVar('--chart-label') || '#8a98ad',
      grid: cssVar('--grid-line') || 'rgba(23,35,61,.08)',
      up: cssVar('--up') || '#e0404f',
      down: cssVar('--down') || '#0b9e68',
      accent: cssVar('--accent') || '#2f6bff',
      accent2: cssVar('--accent-2') || '#0fa8e0',
      flat: cssVar('--text-3') || '#93a1b7'
    };
  }
  function withAlpha(color, a) {
    color = String(color || '').trim();
    if (color.charAt(0) === '#') {
      var hx = color.slice(1);
      if (hx.length === 3) hx = hx[0] + hx[0] + hx[1] + hx[1] + hx[2] + hx[2];
      var num = parseInt(hx, 16);
      return 'rgba(' + ((num >> 16) & 255) + ',' + ((num >> 8) & 255) + ',' + (num & 255) + ',' + a + ')';
    }
    return color;
  }
  function setupCanvas(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return null;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx: ctx, w: w, h: h };
  }
  function animate(ms, cb) {
    if (prefersReduced() || ms <= 0) { cb(1); return; }
    var t0 = performance.now();
    function frame(t) {
      var p = Math.min(1, (t - t0) / ms);
      cb(1 - Math.pow(1 - p, 3));
      if (p < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  function mountChart(canvas, draw) {
    if (!canvas) return null;
    var entry = { canvas: canvas, draw: draw };
    entry.render = function (anim) {
      var s = setupCanvas(canvas);
      if (!s) return;
      draw(s.ctx, s.w, s.h, chartColors(), anim !== false);
    };
    if (typeof ResizeObserver !== 'undefined') {
      var first = true;
      var ro = new ResizeObserver(function () {
        if (first) { first = false; return; }
        entry.render(false);
      });
      ro.observe(canvas);
      entry.ro = ro;
    }
    chartRegistry.push(entry);
    requestAnimationFrame(function () { entry.render(true); });
    return entry;
  }
  bus.on('theme', function () {
    chartRegistry.forEach(function (e) { e.render(false); });
  });
  window.addEventListener('resize', debounce(function () {
    chartRegistry.forEach(function (e) { e.render(false); });
  }, 150));

  function drawLineChart(canvas, cfg) {
    cfg = cfg || {};
    var defAnim = cfg.animate;
    return mountChart(canvas, function (ctx, w, h, C, anim) {
      var series = cfg.series || [];
      var pad = Object.assign({ l: 42, r: 12, t: 12, b: 22 }, cfg.padding || {});
      var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
      if (iw <= 4 || ih <= 4) return;
      var n = 0;
      series.forEach(function (s) { n = Math.max(n, s.data.length); });
      if (!n) return;
      var minV = cfg.min, maxV = cfg.max;
      if (minV == null || maxV == null) {
        var mn = Infinity, mx = -Infinity;
        series.forEach(function (s) {
          s.data.forEach(function (v) { if (v == null || isNaN(v)) return; mn = Math.min(mn, v); mx = Math.max(mx, v); });
        });
        if (!isFinite(mn)) { mn = 0; mx = 1; }
        if (mx === mn) { mx += 1; mn -= 1; }
        var padv = (mx - mn) * 0.08;
        if (minV == null) minV = mn - padv;
        if (maxV == null) maxV = mx + padv;
      }
      var labels = cfg.labels || [];
      function px(i, len) { return pad.l + (len <= 1 ? iw / 2 : iw * i / (len - 1)); }
      function py(v) { return pad.t + ih * (1 - (v - minV) / (maxV - minV)); }
      function base() {
        ctx.clearRect(0, 0, w, h);
        ctx.font = '10px "Segoe UI","PingFang SC",sans-serif';
        ctx.fillStyle = C.label;
        var rows = 4;
        for (var g = 0; g <= rows; g++) {
          var y = pad.t + ih * g / rows;
          ctx.strokeStyle = C.grid;
          ctx.beginPath();
          ctx.moveTo(pad.l, y + 0.5);
          ctx.lineTo(w - pad.r, y + 0.5);
          ctx.stroke();
          var val = maxV - (maxV - minV) * g / rows;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(cfg.yFmt ? cfg.yFmt(val) : fmt.num(val, 2), pad.l - 7, y);
        }
        if (labels.length) {
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          var step = Math.max(1, Math.ceil(n / 6));
          for (var i = 0; i < n; i += step) {
            ctx.fillText(String(labels[i] || '').slice(-5), px(i, n), h - pad.b + 6);
          }
        }
      }
      function drawSeries(t) {
        var clipW = iw * t + 2;
        series.forEach(function (s) {
          var data = s.data;
          var color = s.color || C.accent;
          ctx.save();
          ctx.beginPath();
          ctx.rect(pad.l - 1, 0, clipW, h);
          ctx.clip();
          if (s.fill) {
            var grad = ctx.createLinearGradient(0, pad.t, 0, h - pad.b);
            grad.addColorStop(0, withAlpha(color, 0.2));
            grad.addColorStop(1, withAlpha(color, 0));
            ctx.beginPath();
            var started = false;
            data.forEach(function (v, i) {
              if (v == null || isNaN(v)) return;
              var X = px(i, data.length), Y = py(v);
              if (!started) { ctx.moveTo(X, Y); started = true; } else ctx.lineTo(X, Y);
            });
            if (started) {
              ctx.lineTo(px(data.length - 1, data.length), pad.t + ih);
              ctx.lineTo(px(0, data.length), pad.t + ih);
              ctx.closePath();
              ctx.fillStyle = grad;
              ctx.fill();
            }
          }
          ctx.beginPath();
          var began = false;
          data.forEach(function (v, i) {
            if (v == null || isNaN(v)) return;
            var X = px(i, data.length), Y = py(v);
            if (!began) { ctx.moveTo(X, Y); began = true; } else ctx.lineTo(X, Y);
          });
          ctx.strokeStyle = color;
          ctx.lineWidth = s.width || 1.8;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          if (s.dash) ctx.setLineDash(s.dash);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        });
      }
      if (defAnim === false) { base(); drawSeries(1); }
      else animate(680, function (t) { base(); drawSeries(t); });
    });
  }

  function drawBarsChart(canvas, cfg) {
    cfg = cfg || {};
    return mountChart(canvas, function (ctx, w, h, C, anim) {
      var items = cfg.items || [];
      if (!items.length) return;
      var pad = Object.assign({ l: 40, r: 10, t: 16, b: 26 }, cfg.padding || {});
      var iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
      if (iw <= 4 || ih <= 4) return;
      var mn = 0, mx = 0;
      items.forEach(function (it) { mn = Math.min(mn, it.value); mx = Math.max(mx, it.value); });
      if (mx === mn) mx = mn + 1;
      var range = mx - mn;
      var zeroY = pad.t + ih * (1 - (0 - mn) / range);
      function barColor(it) {
        if (it.color) return it.color;
        if (it.tone && C[it.tone]) return C[it.tone];
        return it.value >= 0 ? (cfg.posColor || C.up) : (cfg.negColor || C.down);
      }
      function base() {
        ctx.clearRect(0, 0, w, h);
        ctx.font = '10px "Segoe UI","PingFang SC",sans-serif';
        ctx.fillStyle = C.label;
        var rows = 4;
        for (var g = 0; g <= rows; g++) {
          var y = pad.t + ih * g / rows;
          ctx.strokeStyle = C.grid;
          ctx.beginPath();
          ctx.moveTo(pad.l, y + 0.5);
          ctx.lineTo(w - pad.r, y + 0.5);
          ctx.stroke();
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(cfg.yFmt ? cfg.yFmt(mx - range * g / rows) : fmt.num(mx - range * g / rows, 0), pad.l - 7, y);
        }
        if (mn < 0 && mx > 0) {
          ctx.strokeStyle = withAlpha(C.text, 0.35);
          ctx.beginPath();
          ctx.moveTo(pad.l, zeroY + 0.5);
          ctx.lineTo(w - pad.r, zeroY + 0.5);
          ctx.stroke();
        }
      }
      var slot = iw / items.length;
      var gapRatio = cfg.kind === 'hist' ? 0.18 : 0.32;
      var bw = Math.max(2, slot * (1 - gapRatio));
      function drawBars(t) {
        base();
        items.forEach(function (it, i) {
          var X = pad.l + slot * i + (slot - bw) / 2;
          var v = it.value * t;
          var yV = pad.t + ih * (1 - (v - mn) / range);
          var color = barColor(it);
          var Y1 = Math.min(yV, zeroY), Y2 = Math.max(yV, zeroY);
          ctx.fillStyle = color;
          var radius = Math.min(3, bw / 2);
          roundedRect(ctx, X, Y1, bw, Math.max(1.5, Y2 - Y1), radius);
          ctx.fill();
          ctx.fillStyle = C.label;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          if (slot > 26 || items.length <= 12) {
            ctx.fillText(String(it.label), X + bw / 2, h - pad.b + 6);
          } else if (i % 2 === 0) {
            ctx.fillText(String(it.label), X + bw / 2, h - pad.b + 6);
          }
          if (cfg.showValues && items.length <= 14) {
            ctx.fillStyle = C.text;
            ctx.textBaseline = 'bottom';
            ctx.fillText(cfg.valueFmt ? cfg.valueFmt(it.value) : fmt.num(it.value, 1), X + bw / 2, Y1 - 3);
          }
        });
      }
      if (cfg.animate === false) drawBars(1);
      else animate(650, drawBars);
    });
  }
  function roundedRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  function drawDonutChart(canvas, cfg) {
    cfg = cfg || {};
    return mountChart(canvas, function (ctx, w, h, C, anim) {
      var segs = (cfg.segments || []).filter(function (s) { return s && s.value > 0; });
      var total = segs.reduce(function (a, s) { return a + s.value; }, 0);
      var thick = cfg.thickness || 14;
      var R = Math.min(w, h) / 2 - 8;
      if (R < thick) return;
      var cx = w / 2, cy = h / 2;
      function frame(t) {
        ctx.clearRect(0, 0, w, h);
        if (!total) {
          ctx.beginPath();
          ctx.strokeStyle = C.grid;
          ctx.lineWidth = thick;
          ctx.arc(cx, cy, R - thick / 2, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          var start = -Math.PI / 2;
          var limit = start + Math.PI * 2 * t;
          var acc = 0;
          var gap = segs.length > 1 ? 0.012 : 0;
          segs.forEach(function (s) {
            var frac = s.value / total;
            var a0 = start + acc * Math.PI * 2;
            var a1 = start + (acc + frac) * Math.PI * 2;
            acc += frac;
            if (a0 >= limit) return;
            var a1c = Math.min(a1, limit);
            ctx.beginPath();
            ctx.strokeStyle = s.color || C.accent;
            ctx.lineWidth = thick;
            ctx.arc(cx, cy, R - thick / 2, a0 + gap, Math.max(a0 + gap + 0.01, a1c - gap));
            ctx.stroke();
          });
        }
        if (cfg.center) {
          ctx.textAlign = 'center';
          if (cfg.center.value != null) {
            ctx.fillStyle = C.text;
            ctx.font = '700 17px "Segoe UI","PingFang SC",sans-serif';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(cfg.center.value), cx, cy - 4);
          }
          if (cfg.center.label) {
            ctx.fillStyle = C.label;
            ctx.font = '10px "Segoe UI","PingFang SC",sans-serif';
            ctx.textBaseline = 'top';
            ctx.fillText(String(cfg.center.label), cx, cy + 14);
          }
        }
      }
      if (cfg.animate === false) frame(1);
      else animate(780, frame);
    });
  }

  function drawCandlesChart(canvas, cfg) {
    cfg = cfg || {};
    return mountChart(canvas, function (ctx, w, h, C, anim) {
      var data = cfg.data || [];
      if (!data.length) return;
      var hasVol = !!cfg.volume;
      var pad = { l: 46, r: 12, t: 12, b: 20 };
      var iw = w - pad.l - pad.r;
      var totalH = h - pad.t - pad.b;
      var priceH = hasVol ? totalH * 0.72 : totalH;
      var volTop = pad.t + priceH + 16;
      var volH = hasVol ? totalH - priceH - 16 : 0;
      var mn = Infinity, mx = -Infinity, maxVol = 1;
      data.forEach(function (d) {
        mn = Math.min(mn, d.low); mx = Math.max(mx, d.high);
        maxVol = Math.max(maxVol, d.vol || 0);
      });
      (cfg.maLines || []).forEach(function (m) {
        m.data.forEach(function (v) { if (v != null) { mn = Math.min(mn, v); mx = Math.max(mx, v); } });
      });
      var range = mx - mn || 1;
      mn -= range * 0.04; mx += range * 0.04;
      range = mx - mn;
      function py(v) { return pad.t + priceH * (1 - (v - mn) / range); }
      var n = data.length;
      var step = iw / n;
      var bw = Math.max(1.5, Math.min(9, step * 0.62));
      function frame(t) {
        ctx.clearRect(0, 0, w, h);
        ctx.font = '10px "Segoe UI","PingFang SC",sans-serif';
        for (var g = 0; g <= 4; g++) {
          var y = pad.t + priceH * g / 4;
          ctx.strokeStyle = C.grid;
          ctx.beginPath();
          ctx.moveTo(pad.l, y + 0.5);
          ctx.lineTo(w - pad.r, y + 0.5);
          ctx.stroke();
          ctx.fillStyle = C.label;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmt.num(mx - range * g / 4, 2), pad.l - 7, y);
        }
        var labelStep = Math.max(1, Math.ceil(n / 6));
        for (var i = 0; i < n; i += labelStep) {
          ctx.fillStyle = C.label;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(String(data[i].date).slice(5), pad.l + step * i + step / 2, h - pad.b + 5);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(pad.l, 0, iw * t + 1, h);
        ctx.clip();
        data.forEach(function (d, i) {
          var X = pad.l + step * i + step / 2;
          var up = d.close >= d.open;
          var color = up ? C.up : C.down;
          ctx.strokeStyle = color;
          ctx.fillStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(X, py(d.high));
          ctx.lineTo(X, py(d.low));
          ctx.stroke();
          var yO = py(d.open), yC = py(d.close);
          var top = Math.min(yO, yC);
          var bh = Math.max(1, Math.abs(yO - yC));
          ctx.fillRect(X - bw / 2, top, bw, bh);
          if (hasVol) {
            var vh = volH * (d.vol / maxVol);
            ctx.globalAlpha = 0.5;
            ctx.fillRect(X - bw / 2, volTop + volH - vh, bw, vh);
            ctx.globalAlpha = 1;
          }
        });
        (cfg.maLines || []).forEach(function (m) {
          ctx.beginPath();
          var began = false;
          m.data.forEach(function (v, i) {
            if (v == null) return;
            var X = pad.l + step * i + step / 2;
            var Y = py(v);
            if (!began) { ctx.moveTo(X, Y); began = true; } else ctx.lineTo(X, Y);
          });
          ctx.strokeStyle = m.color || C.accent2;
          ctx.lineWidth = 1.2;
          ctx.lineJoin = 'round';
          ctx.stroke();
        });
        ctx.restore();
      }
      if (cfg.animate === false) frame(1);
      else animate(760, frame);
    });
  }

  BH.chart = {
    line: drawLineChart,
    bars: drawBarsChart,
    hist: function (canvas, cfg) { cfg = cfg || {}; cfg.kind = 'hist'; return drawBarsChart(canvas, cfg); },
    donut: drawDonutChart,
    candles: drawCandlesChart
  };

  /* ================= 骨架屏 / 空态 ================= */
  function skeleton(el, kind, count) {
    if (!el) return;
    kind = kind || 'cards';
    count = count || 3;
    var html = '', i;
    if (kind === 'hero') {
      html = '<div class="sk-card" style="padding:0;overflow:hidden"><div class="sk" style="height:212px;border-radius:14px"></div></div>';
    } else if (kind === 'chart') {
      html = '<div class="sk-card"><div class="sk sk-line w40"></div><div class="sk sk-num" style="width:36%"></div><div class="sk sk-chart"></div></div>';
    } else if (kind === 'table') {
      html = '<div class="sk-card"><div class="sk sk-line w40"></div>';
      for (i = 0; i < count; i++) html += '<div class="sk sk-line"></div>';
      html += '</div>';
    } else if (kind === 'stats') {
      html = '<div class="stat-grid">';
      for (i = 0; i < count; i++) {
        html += '<div class="sk-card" style="padding:12px"><div class="sk sk-line w60"></div><div class="sk sk-num"></div></div>';
      }
      html += '</div>';
    } else if (kind === 'list') {
      html = '<div class="sk-card">';
      for (i = 0; i < count; i++) html += '<div class="sk sk-line' + (i % 2 ? ' w80' : '') + '"></div>';
      html += '</div>';
    } else {
      html = '<div class="grid grid-3">';
      for (i = 0; i < count; i++) {
        html += '<div class="sk-card"><div class="sk sk-line w40"></div><div class="sk sk-num"></div><div class="sk sk-line"></div><div class="sk sk-line w80"></div><div class="sk sk-chart" style="height:110px"></div></div>';
      }
      html += '</div>';
    }
    el.innerHTML = html;
  }

  function empty(el, title, desc, retry) {
    if (!el) return;
    el.innerHTML = '<div class="empty-card"><div class="eico">' + icon('info') + '</div>' +
      '<div class="et">' + esc(title || '暂无数据') + '</div>' +
      (desc ? '<div class="ed">' + esc(desc) + '</div>' : '') +
      (retry ? '<div class="eb"><button class="btn sm primary" data-retry>' + icon('refresh') + '重试</button></div>' : '') +
      '</div>';
    if (retry) {
      var btn = el.querySelector('[data-retry]');
      if (btn) btn.addEventListener('click', function () {
        skeleton(el, 'list', 4);
        retry();
      });
    }
  }

  function fail(el, err, retry) {
    empty(el, '数据加载失败', (err && err.message ? err.message : '接口暂不可用') + ' · 请稍后重试', retry);
  }

  /* ================= 评分环 / 因子条 ================= */
  function scoreRing(el, score, color) {
    if (!el) return;
    score = clamp(Number(score) || 0, 0, 100);
    var r = 22, c = 2 * Math.PI * r;
    el.innerHTML = '<svg viewBox="0 0 54 54"><circle class="bg" cx="27" cy="27" r="' + r + '"/>' +
      '<circle class="arc" cx="27" cy="27" r="' + r + '" stroke="' + (color || 'var(--accent)') + '" ' +
      'stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + c.toFixed(1) + '" data-target="' + (c * (1 - score / 100)).toFixed(1) + '"/></svg>' +
      '<div class="num"><b>' + Math.round(score) + '</b><span>评分</span></div>';
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var arc = el.querySelector('.arc');
        if (arc) arc.style.strokeDashoffset = arc.getAttribute('data-target');
      });
    });
  }

  function fillBars(scope) {
    requestAnimationFrame(function () {
      $$('.ff[data-v]', scope || document).forEach(function (el) {
        el.style.width = clamp(Number(el.getAttribute('data-v')) || 0, 0, 100) + '%';
      });
    });
  }

  function factorBars(list) {
    return (list || []).map(function (f, i) {
      return '<div class="factor f' + ((i % 6) + 1) + '"><span class="fl">' + esc(f.label) + '</span>' +
        '<span class="ft"><i class="ff" data-v="' + clamp(f.value, 0, 100) + '"></i></span>' +
        '<span class="fv">' + Math.round(f.value) + '</span></div>';
    }).join('');
  }

  /* ================= 选项卡 ================= */
  function tabs(root, cb) {
    root = typeof root === 'string' ? $(root) : root;
    if (!root) return null;
    var btns = $$('.tab', root);
    function activate(name) {
      btns.forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === name); });
      $$('[data-panel]', root).forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-panel') === name); });
      if (cb) cb(name);
    }
    btns.forEach(function (b) {
      b.addEventListener('click', function () { activate(b.getAttribute('data-tab')); });
    });
    var initial = root.querySelector('.tab.active') || btns[0];
    if (initial) activate(initial.getAttribute('data-tab'));
    return { activate: activate };
  }

  /* ================= 问 AI 弹窗 ================= */
  var aiMask = null;
  function aiKeydown(e) { if (e.key === 'Escape') closeAI(); }
  function closeAI() {
    if (aiMask && aiMask.parentNode) aiMask.parentNode.removeChild(aiMask);
    aiMask = null;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', aiKeydown);
  }
  function renderAIResult(container, resp, question) {
    var answerHtml = esc(resp.answer || '').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    var tools = resp.tools_called || [];
    var toolsHtml = '';
    if (tools.length) {
      toolsHtml = '<details class="tools-fold"><summary>' + icon('layers') +
        '<span>本次调用了 ' + tools.length + ' 个工具</span><span class="cnt">tools_called</span>' +
        icon('chevronDown', 'caret') + '</summary><div class="tool-list">' +
        tools.map(function (t) {
          var args = '';
          try { args = JSON.stringify(t.args || {}); } catch (e) { args = ''; }
          if (args.length > 90) args = args.slice(0, 90) + '…';
          return '<div class="tool-row"><span class="tname">' + esc(t.tool) + '</span>' +
            '<span class="targs">' + esc(args) + '</span><span class="tms">' + (t.ms != null ? t.ms + ' ms' : '') + '</span></div>';
        }).join('') + '</div></details>';
    }
    container.innerHTML =
      '<div class="ai-block-title">' + icon('spark') + 'AI 分析结论</div>' +
      '<div class="ai-answer">' + answerHtml + '</div>' + toolsHtml +
      '<div class="ai-disclaimer-bar">' + icon('alert') +
      '<div><b>免责声明</b> · ' + esc(resp.disclaimer || '仅供研究，不构成投资建议。') + '</div></div>';
  }

  function askAI(ref, question) {
    ref = ref || { type: 'market' };
    closeAI();
    var refLabel = ref.code ? (quoteName(ref.code) + ' · ' + ref.code) : (ref.name || '大盘 · 全市场');
    aiMask = document.createElement('div');
    aiMask.className = 'modal-mask';
    aiMask.innerHTML =
      '<div class="modal ai-modal" role="dialog" aria-modal="true">' +
      '<div class="modal-hd">' + icon('spark') +
      '<div><h3>问 AI · BlueHunter 投研助手</h3><div class="sub">多工具智能体研判 · 结论可溯源</div></div>' +
      '<span class="ai-ref-chip">' + esc(refLabel) + '</span>' +
      '<button class="icon-btn close" data-close title="关闭">' + icon('close') + '</button></div>' +
      '<div class="modal-bd">' +
      '<div class="flex gap8 mb8"><span class="xs dim">工具链 · quote / kline / indicators / flow / sector / news / calendar</span></div>' +
      '<textarea class="ask-input" id="bh-ai-q" placeholder="写下你的问题，例如：结合资金流和 20 日区间，分析一下当前位置的风险收益比"></textarea>' +
      '<div id="bh-ai-result" class="mt12"></div>' +
      '</div>' +
      '<div class="modal-ft">' +
      '<button class="btn" data-close>取消</button>' +
      '<button class="btn primary" data-submit>' + icon('spark') + '开始分析</button>' +
      '</div></div>';
    document.body.appendChild(aiMask);
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', aiKeydown);

    var ta = $('#bh-ai-q', aiMask);
    var resultEl = $('#bh-ai-result', aiMask);
    var submitBtn = $('[data-submit]', aiMask);
    ta.value = question || (ref.code ? ('请结合行情、资金流与板块位置，分析 ' + quoteName(ref.code) + ' 当前的短中期机会与风险。') : '请研判当前大盘情绪、主线方向与仓位建议。');
    setTimeout(function () { try { ta.focus(); ta.select(); } catch (e) {} }, 60);

    function doSubmit() {
      var q = ta.value.trim();
      if (!q) { toast('请先输入问题', 'info', 2000); return; }
      submitBtn.disabled = true;
      submitBtn.innerHTML = icon('refresh') + '分析中…';
      resultEl.innerHTML = '<div class="ai-thinking"><span class="spin"></span>正在调用工具链并生成结构化分析…</div>' +
        '<div class="sk sk-line"></div><div class="sk sk-line w80"></div><div class="sk sk-line w60"></div>';
      var started = Date.now();
      api('/api/ai/ask', { method: 'POST', body: { question: q, ref: ref } }).then(function (resp) {
        var wait = Math.max(0, 650 - (Date.now() - started));
        setTimeout(function () {
          renderAIResult(resultEl, resp || {}, q);
          submitBtn.disabled = false;
          submitBtn.innerHTML = icon('spark') + '重新分析';
        }, wait);
      }).catch(function (err) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = icon('spark') + '重试';
        resultEl.innerHTML = '<div class="empty-card"><div class="eico">' + icon('alert') + '</div>' +
          '<div class="et">AI 服务暂不可用</div><div class="ed">' + esc(err && err.message ? err.message : '请稍后再试') + '</div></div>';
        toast('AI 分析请求失败', 'error');
      });
    }
    submitBtn.addEventListener('click', doSubmit);
    $$('[data-close]', aiMask).forEach(function (b) { b.addEventListener('click', closeAI); });
    aiMask.addEventListener('click', function (e) { if (e.target === aiMask) closeAI(); });
  }

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-ai]') : null;
    if (!t) return;
    e.preventDefault();
    var ref = { type: 'market' };
    try { ref = JSON.parse(t.getAttribute('data-ai')) || ref; } catch (err) {}
    askAI(ref, t.getAttribute('data-ai-q') || '');
  });

  BH.roll = roll;
  BH.particles = particles;
  BH.skeleton = skeleton;
  BH.empty = empty;
  BH.fail = fail;
  BH.scoreRing = scoreRing;
  BH.fillBars = fillBars;
  BH.factorBars = factorBars;
  BH.tabs = tabs;
  BH.askAI = askAI;
  BH.quoteName = quoteName;

  /* ================= 启动 ================= */
  function boot() {
    buildSidebar();
    buildTopbar();
    disclaimer();
    if (mockActive) setDemoChip();
    try {
      if (!document.querySelector('link[rel="icon"]')) {
        var fav = document.createElement('link');
        fav.rel = 'icon';
        fav.href = 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="#081020"/>' +
          '<path d="M20 5l11 4v8c0 7-4.6 12.3-11 14.8C13.6 29.3 9 24 9 17V9l11-4z" fill="none" stroke="#35d0ff" stroke-width="2"/>' +
          '<path d="M15 26V15h4.4a2.8 2.8 0 010 5.6H15m4.4 0a2.8 2.8 0 010 5.4" stroke="#2f7dff" stroke-width="2" fill="none" stroke-linecap="round"/>' +
          '<path d="M26.5 15v11m0-5.5h-5.4m5.4-5.5h-5.4" stroke="#2f7dff" stroke-width="2" stroke-linecap="round"/></svg>'
        );
        document.head.appendChild(fav);
      }
    } catch (e) {}
    setInterval(function () {
      if (!document.hidden) refreshIndices();
    }, 5000);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshIndices();
    });
  }

  function guarded(fn) {
    return function () {
      try {
        var r = fn();
        if (r && typeof r.catch === 'function') {
          r.catch(function () { toast('部分数据加载失败，可稍后刷新重试', 'warn'); });
        }
      } catch (e) {
        toast('页面模块初始化异常，已降级显示', 'error');
      }
    };
  }

  BH.ready = function (fn) {
    var run = guarded(fn);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
    else run();
  };

  var errShownAt = 0;
  window.addEventListener('error', function () {
    var now = Date.now();
    if (now - errShownAt < 6000) return;
    errShownAt = now;
    toast('页面遇到异常，已自动降级，不影响浏览', 'warn');
  });
  window.addEventListener('unhandledrejection', function (e) {
    if (e && e.preventDefault) e.preventDefault();
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
