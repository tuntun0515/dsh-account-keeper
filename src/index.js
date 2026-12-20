/**
 * dsh-account-keeper v0.1 — 账号保活 · 统一管理（Host half）
 *
 * - Registry of platforms (video / reading / AI free-quota) kept in a local
 *   JSON file OUTSIDE the knowledge base (cookies are secret).
 * - Heartbeat: with a user-supplied Cookie header, periodically visits the
 *   platform (and a login-check endpoint where known) so the session stays
 *   warm; heuristics label each account online / expired / unknown.
 * - Daily check-in tracker (manual mark; "open check-in page" button in UI).
 * - One shared operation layer for: the Settings page (HTTP route), the
 *   `account_keeper` agent tool, and the automatic timer.
 *
 * Honest limits (surfaced in the UI): cannot create credentials, cannot log in
 * for you, cannot guarantee a platform will not expire a session; auto check-in
 * claiming is not implemented for sites without a stable public API.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const name = 'dsh-account-keeper';
export const inject = ['tools', 'webServer'];

const DEFAULTS = { enabled: true, dataDir: 'E:\\快点阅读\\插件数据\\dsh-account-keeper', routePath: '/api/account-keeper', autoKeepAlive: true, intervalHours: 12 };
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LOGIN_WORDS = ['登录', '登入', '扫码', 'sign in', 'log in', 'login', 'passport'];

// 点击“登录并自动绑定”时打开的登录页。登录在一个独立的浏览器窗口里完成，
// 插件通过 Chrome DevTools Protocol 读取该窗口的 Cookie，不需要用户手动复制。
const LOGIN_URLS = {
  bilibili: 'https://passport.bilibili.com/login',
  xiaohongshu: 'https://www.xiaohongshu.com/explore',
  douyin: 'https://www.douyin.com/',
  kuaishou: 'https://www.kuaishou.com/',
  fanqie: 'https://fanqienovel.com/',
  qimao: 'https://www.qimao.com/',
  qqread: 'https://book.qq.com/',
  qidian: 'https://www.qidian.com/',
  jinjiang: 'https://www.jjwxc.net/',
  zhihu: 'https://www.zhihu.com/signin',
  zhangyue: 'https://www.zhangyue.com/',
  baidu: 'https://xiaoshuo.baidu.com/',
};
// 登录成功的“铁证”Cookie；没有列出的平台退化为启发式判断。
const REQUIRED_COOKIES = {
  bilibili: ['SESSDATA'],
  xiaohongshu: ['web_session'],
  douyin: ['sessionid', 'sessionid_ss', 'sid_guard'],
  kuaishou: ['kuaishou.web.cp.api_st', 'userId'],
  fanqie: ['sessionid', 'sid_tt', 'passport_csrf_token'],
  qimao: ['token', 'uid', 'sessionid'],
  qqread: ['uin', 'p_skey', 'skey', 'ywopenid'],
  qidian: ['uin', 'p_skey', 'skey', 'ywopenid'],
  jinjiang: ['auth', 'jjwxc', 'token'],
  zhihu: ['z_c0'],
  zhangyue: ['token', 'uid', 'session'],
  baidu: ['BDUSS', 'STOKEN'],
};

export const CATALOG = [
  // 视频 / 内容平台
  { id: 'bilibili', name: '哔哩哔哩', group: '视频平台', home: 'https://www.bilibili.com/', check: 'https://api.bilibili.com/x/web-interface/nav', checkin: 'https://www.bilibili.com/blackboard/activity-mi4EeH0fGX.html', hint: 'Cookie 需含 SESSDATA；nav 接口返回 isLogin=true 即在线' },
  { id: 'xiaohongshu', name: '小红书', group: '视频平台', home: 'https://www.xiaohongshu.com/explore', check: 'https://www.xiaohongshu.com/explore', checkin: 'https://www.xiaohongshu.com/', hint: 'Cookie 需含 web_session' },
  { id: 'douyin', name: '抖音', group: '视频平台', home: 'https://www.douyin.com/', check: 'https://www.douyin.com/', checkin: 'https://www.douyin.com/', hint: '网页版登录 Cookie' },
  { id: 'kuaishou', name: '快手', group: '视频平台', home: 'https://www.kuaishou.com/', check: 'https://www.kuaishou.com/', checkin: 'https://www.kuaishou.com/', hint: '网页版登录 Cookie' },
  // 阅读 / 写作平台
  { id: 'fanqie', name: '番茄小说 / 番茄作家助手', group: '阅读平台', home: 'https://fanqienovel.com/', checkin: 'https://fanqienovel.com/', hint: '含作家后台 Cookie 更佳' },
  { id: 'qimao', name: '七猫 / 七猫作家助手', group: '阅读平台', home: 'https://www.qimao.com/', checkin: 'https://www.qimao.com/', allow: ['https://writer.qimao.com/', 'https://zuojia.qimao.com/'], hint: '含作家后台 Cookie 更佳' },
  { id: 'qqread', name: 'QQ阅读 / 阅文', group: '阅读平台', home: 'https://book.qq.com/', checkin: 'https://book.qq.com/', allow: ['https://write.qq.com/', 'https://m.book.qq.com/'], hint: '含作家专区 write.qq.com Cookie 更佳' },
  { id: 'qidian', name: '起点中文网 / 作家助手', group: '阅读平台', home: 'https://www.qidian.com/', checkin: 'https://www.qidian.com/', allow: ['https://m.qidian.com/', 'https://write.qq.com/'], hint: '阅文统一账号' },
  { id: 'jinjiang', name: '晋江文学城', group: '阅读平台', home: 'https://www.jjwxc.net/', checkin: 'https://www.jjwxc.net/', hint: '作者后台 Cookie' },
  { id: 'zhihu', name: '知乎 / 盐选', group: '阅读平台', home: 'https://www.zhihu.com/', checkin: 'https://www.zhihu.com/', hint: '含 z_c0' },
  { id: 'zhangyue', name: '掌阅', group: '阅读平台', home: 'https://www.zhangyue.com/', checkin: 'https://www.zhangyue.com/', hint: '网页版 Cookie' },
  { id: 'baidu', name: '百度小说 / 百家号', group: '阅读平台', home: 'https://xiaoshuo.baidu.com/', checkin: 'https://xiaoshuo.baidu.com/', hint: '网页版 Cookie' },

];

function nowISO() { return new Date().toISOString(); }
function todayKey() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

export function apply(ctx, rawConfig = {}) {
  const cfg = { ...DEFAULTS, ...(rawConfig || {}) };
  if (cfg.enabled === false) return;
  const dir = String(cfg.dataDir || DEFAULTS.dataDir);
  const stateFile = join(dir, 'accounts.json');
  const cat = new Map(CATALOG.map(p => [p.id, p]));

  function load() {
    try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    let st = null;
    try { st = JSON.parse(readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
    if (!st || typeof st !== 'object') st = {};
    if (!st.accounts || typeof st.accounts !== 'object') st.accounts = {};
    if (!st.auto || typeof st.auto !== 'object') st.auto = { enabled: cfg.autoKeepAlive !== false, intervalHours: Number(cfg.intervalHours) || 12 };
    if (st.auto.enabled === undefined) st.auto.enabled = cfg.autoKeepAlive !== false;
    if (!st.auto.intervalHours) st.auto.intervalHours = Number(cfg.intervalHours) || 12;
    if (!Array.isArray(st.custom)) st.custom = [];
    return st;
  }
  function save(st) {
    try { mkdirSync(dir, { recursive: true }); writeFileSync(stateFile, JSON.stringify(st, null, 2), 'utf8'); } catch { /* ignore */ }
  }

  // --- 浏览器登录窗口 + 自动读取 Cookie -----------------------------------
  // 每个平台使用独立的浏览器资料目录，绝不碰用户日常浏览器的登录态；
  // 登录完成后通过 CDP 读取 Cookie 并写入 accounts.json。
  const loginSessions = new Map();

  function findBrowser() {
    const candidates = [
      process.env.DSH_CHROME_PATH,
      process.env.CHROME_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
    for (const p of candidates) { if (p && existsSync(p)) return p; }
    return '';
  }

  async function cdpReady(port, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) return true;
      } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 400));
    }
    return false;
  }

  async function pageWsUrl(port, targetUrl) {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
        const list = await r.json();
        const pages = (Array.isArray(list) ? list : []).filter(t => t.type === 'page' && t.webSocketDebuggerUrl && !/^(devtools|chrome|edge):\/\//.test(t.url || ''));
        const hit = pages.find(t => targetUrl && (t.url || '').includes(new URL(targetUrl).hostname));
        if (hit || pages[0]) return (hit || pages[0]).webSocketDebuggerUrl;
      } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 400));
    }
    return '';
  }

  function connectCdp(wsUrl) {
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocket(wsUrl); } catch (e) { return reject(e); }
      let seq = 0;
      const pending = new Map();
      const failAll = (err) => { for (const { rej } of pending.values()) { try { rej(err); } catch { /* ignore */ } } pending.clear(); };
      const send = (method, params = {}) => new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { pending.delete(id); rej(e); return; }
        setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error('CDP 超时：' + method)); } }, 15000);
      });
      ws.onmessage = (ev) => {
        let msg; try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.id && pending.has(msg.id)) {
          const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || 'CDP 错误')); else res(msg.result || {});
        }
      };
      ws.onerror = () => { failAll(new Error('无法连接浏览器调试端口')); reject(new Error('无法连接浏览器调试端口')); };
      ws.onclose = () => { failAll(new Error('浏览器窗口已关闭')); };
      ws.onopen = () => resolve({ send, close: () => { try { ws.close(); } catch { /* ignore */ } } });
      setTimeout(() => { if (ws.readyState !== 1) { try { ws.close(); } catch { /* ignore */ } reject(new Error('连接浏览器调试端口超时')); } }, 10000);
    });
  }

  function metaHosts(meta, id) {
    const hosts = new Set();
    for (const u of [meta.home, meta.check, meta.checkin, LOGIN_URLS[id], ...(meta.allow || [])]) {
      try { hosts.add(new URL(u).hostname.replace(/^www\./, '')); } catch { /* skip */ }
    }
    return [...hosts];
  }

  function cookieMatches(cookie, hosts) {
    const d = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    if (!d) return false;
    return hosts.some(h => d === h || h.endsWith('.' + d) || d.endsWith('.' + h));
  }

  function pickCookies(all, meta, id) {
    const hosts = metaHosts(meta, id);
    const mine = (all || []).filter(c => cookieMatches(c, hosts));
    const byName = new Map();
    for (const c of mine) {
      const prev = byName.get(c.name);
      if (!prev || String(c.domain || '').length > String(prev.domain || '').length) byName.set(c.name, c);
    }
    return [...byName.values()];
  }

  // baseline 是窗口刚打开时的 Cookie 快照。只有“新出现或值发生变化”的关键
  // Cookie 才算本次登录成功；否则像小红书 web_session 这类游客也会带的
  // Cookie 会让窗口一打开就被误判为已登录、自动关闭。
  function hasLoginCookie(id, cookies, baseline) {
    const isNewOrChanged = (c) => {
      if (!baseline) return true;
      const old = baseline.get(c.name);
      return old === undefined || old !== String(c.value || '');
    };
    const required = REQUIRED_COOKIES[id] || [];
    if (required.length) return required.some(n => cookies.some(c => c.name === n && String(c.value || '').length > 0 && isNewOrChanged(c)));
    return cookies.some(c => /(sess|session|token|auth|ticket|passport|sid|uid|user|login)/i.test(c.name) && String(c.value || '').length >= 8 && isNewOrChanged(c));
  }

  function cookieHeader(cookies) {
    return cookies.map(c => `${c.name}=${c.value}`).join('; ');
  }

  async function killBrowser(session) {
    try { await session.cdp?.send('Browser.close'); } catch { /* ignore */ }
    try { session.cdp?.close(); } catch { /* ignore */ }
    const pid = session.child && session.child.pid;
    if (pid) {
      setTimeout(() => {
        try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
      }, 800);
    }
  }

  async function closeLoginSession(id, markClosed = true) {
    const s = loginSessions.get(id);
    if (!s) return;
    try { if (s.timer) clearInterval(s.timer); } catch { /* ignore */ }
    if (markClosed && s.status !== 'saved') s.status = 'closed';
    loginSessions.delete(id);
    await killBrowser(s);
  }

  async function startLogin(st, id) {
    const meta = cat.get(id) || (st.custom || []).find(c => c.id === id);
    if (!meta) return { error: '未知平台：' + id };
    const existing = loginSessions.get(id);
    if (existing && existing.status === 'waiting') {
      return { ok: true, platform: id, status: 'waiting', note: '登录窗口已经打开，请在那个窗口完成登录', loginUrl: existing.loginUrl };
    }
    if (existing && existing.status === 'saved') return { ok: true, platform: id, status: 'saved', note: '已经读取并保存过登录态' };
    const exe = findBrowser();
    if (!exe) return { error: '找不到 Chrome 或 Edge。请安装 Chrome/Edge，或设置环境变量 DSH_CHROME_PATH 指向浏览器 exe。' };

    const loginUrl = LOGIN_URLS[id] || meta.home || meta.check;
    if (!loginUrl) return { error: '该平台没有可用的登录页 URL' };
    const profileDir = join(dir, 'browser-profiles', id);
    try { mkdirSync(profileDir, { recursive: true }); } catch { /* ignore */ }

    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const port = 9300 + Math.floor(Math.random() * 500);
      let child;
      try {
        child = spawn(exe, [
          `--remote-debugging-port=${port}`,
          `--user-data-dir=${profileDir}`,
          '--no-first-run', '--no-default-browser-check',
          '--disable-blink-features=AutomationControlled',
          '--lang=zh-CN',
          loginUrl,
        ], { stdio: 'ignore', windowsHide: false });
      } catch (e) { lastErr = String(e && e.message ? e.message : e); continue; }

      if (!(await cdpReady(port, 25000))) {
        lastErr = '浏览器调试端口未就绪';
        try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
        continue;
      }
      const wsUrl = await pageWsUrl(port, loginUrl);
      if (!wsUrl) { lastErr = '没有找到可用的登录页面'; try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ } continue; }
      let cdp;
      try { cdp = await connectCdp(wsUrl); } catch (e) { lastErr = String(e && e.message ? e.message : e); try { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ } continue; }

      const session = { id, port, child, cdp, status: 'waiting', startedAt: nowISO(), startedAtMs: Date.now(), loginUrl, cookieCount: 0, baseline: new Map(), note: '等待你在浏览器窗口里登录…', lastError: '' };
      loginSessions.set(id, session);
      try { await cdp.send('Network.enable'); } catch { /* ignore */ }
      try { await cdp.send('Page.enable'); } catch { /* ignore */ }
      // 等页面把游客 Cookie 都发完（小红书等站点打开即带 web_session），
      // 再记录基线；否则会把“游客 Cookie”误当成“登录成功”。
      try {
        await new Promise(r => setTimeout(r, 3500));
        const baseRes = await cdp.send('Storage.getCookies');
        const baseCookies = pickCookies(baseRes.cookies || [], meta, id);
        session.baseline = new Map(baseCookies.map(c => [c.name, String(c.value || '')]));
        session.startedAtMs = Date.now();
      } catch { /* baseline empty: any required cookie counts */ }

      const poll = async () => {
        if (session.status !== 'waiting' || session.polling) return;
        session.polling = true;
        try {
          // 至少给用户 3 秒看清登录页，避免任何瞬时 Cookie 造成误判。
          if (Date.now() - session.startedAtMs < 3000) return;
          const res = await cdp.send('Storage.getCookies');
          const cookies = pickCookies(res.cookies || [], meta, id);
          session.cookieCount = cookies.length;
          if (!hasLoginCookie(id, cookies, session.baseline)) return;
          const header = cookieHeader(cookies);
          if (!header) return;
          const st2 = load();
          const prev = st2.accounts[id] || {};
          st2.accounts[id] = {
            ...prev, platform: id, label: prev.label || meta.name, cookie: header, enabled: true,
            status: 'unknown', lastNote: '从浏览器登录窗口自动读取', lastCheck: nowISO(),
          };
          save(st2);
          session.cookieCount = cookies.length;
          session.note = '已读到 Cookie，正在向平台确认登录态…';
          let check = null;
          try { check = await checkOne(st2, id, {}); } catch { /* check is best effort */ }
          if (check && check.status === 'expired') {
            // 游客/过期 Cookie：不关窗口、不宣布成功；重置基线，继续等你登录。
            session.status = 'waiting';
            session.note = '读到 Cookie，但平台仍显示未登录；请继续在窗口里完成登录…';
            session.baseline = new Map(cookies.map(c => [c.name, String(c.value || '')]));
            return;
          }
          session.status = 'saved';
          session.note = '已读取登录 Cookie 并保存（只存本机，不进知识库）。窗口保持打开，确认无误后点“关闭登录窗口”。';
          try { if (session.timer) clearInterval(session.timer); } catch { /* ignore */ }
        } catch (e) {
          session.lastError = String(e && e.message ? e.message : e);
          if (/关闭|closed|disconnected/i.test(session.lastError)) session.status = 'closed';
        } finally { session.polling = false; }
      };
      session.timer = setInterval(() => { poll().catch(() => {}); }, 1800);
      if (session.timer.unref) session.timer.unref();
      setTimeout(() => { poll().catch(() => {}); }, 1200);
      return { ok: true, platform: id, status: 'waiting', loginUrl, port, browser: exe.split('\\').pop(), note: '已打开登录窗口，请在弹出的浏览器里完成登录；成功后会自动读取 Cookie。' };
    }
    return { error: '打开登录窗口失败：' + (lastErr || '未知原因') };
  }

  function loginStatus(st, id) {
    const a = st.accounts[id];
    const s = loginSessions.get(id);
    if (!s) {
      if (a && a.cookie) return { ok: true, platform: id, status: 'saved', already: true, note: '已有保存的登录态', state: sanitize(st) };
      return { ok: true, platform: id, status: 'idle', note: '没有进行中的登录窗口' };
    }
    const alive = !s.child || s.child.exitCode === null;
    if (!alive && s.status === 'waiting') s.status = 'closed';
    const out = { ok: true, platform: id, status: s.status, cookieCount: s.cookieCount || 0, loginUrl: s.loginUrl, note: s.note, lastError: s.lastError || '', alive };
    if (s.status === 'saved') out.state = sanitize(st);
    return out;
  }

  // 有些平台登录后的 Cookie 名称不在 REQUIRED_COOKIES 里；用户确认“已登录”时，
  // 允许直接读取当前窗口的全部 Cookie 并保存（仍由平台 check 判在线/失效）。
  async function forceLogin(st, id) {
    const s = loginSessions.get(id);
    if (!s) return { error: '没有进行中的登录窗口，请先点“登录并自动绑定”' };
    const meta = cat.get(id) || (st.custom || []).find(c => c.id === id);
    if (!meta) return { error: '未知平台：' + id };
    let cookies;
    try { cookies = pickCookies((await s.cdp.send('Storage.getCookies')).cookies || [], meta, id); }
    catch (e) { return { error: '读取浏览器 Cookie 失败：' + String(e && e.message ? e.message : e) }; }
    if (!cookies.length) return { error: '还没读到任何 Cookie，请确认登录页面已打开并完成登录' };
    const header = cookieHeader(cookies);
    const prev = st.accounts[id] || {};
    st.accounts[id] = { ...prev, platform: id, label: prev.label || meta.name, cookie: header, enabled: true, status: 'unknown', lastNote: '按你的确认从浏览器保存', lastCheck: nowISO() };
    save(st);
    s.status = 'saved'; s.note = '已按你的确认保存 Cookie'; s.cookieCount = cookies.length;
    try { if (s.timer) clearInterval(s.timer); } catch { /* ignore */ }
    setTimeout(() => { closeLoginSession(id, false).catch(() => {}); }, 1200);
    let check = null;
    try { check = await checkOne(st, id, {}); } catch { /* best effort */ }
    return { ok: true, platform: id, status: 'saved', note: '已保存，登录检查：' + (check && check.status ? check.status : '待检查'), state: sanitize(st) };
  }

  function publicCatalog(st) {
    const custom = (st.custom || []).map(c => ({ id: c.id, name: c.name, group: c.group || '自定义', home: c.home || '', check: c.check || c.home || '', checkin: c.checkin || c.home || '', hint: c.hint || '自定义平台', custom: true }));
    return [...CATALOG.map(p => ({ ...p, custom: false })), ...custom];
  }
  function sanitize(st) {
    const accounts = {};
    for (const [id, a] of Object.entries(st.accounts)) {
      const { cookie, ...rest } = a;
      accounts[id] = { ...rest, hasCookie: !!cookie, cookieTail: cookie ? cookie.slice(-4) : '' };
    }
    return { auto: st.auto, today: todayKey(), accounts, catalog: publicCatalog(st), limits: { note: '只做视频/阅读平台的登录保活与心跳；AI 免费额度由其他插件负责' } };
  }

  async function checkOne(st, id, opts = {}) {
    const meta = cat.get(id) || (st.custom || []).find(c => c.id === id);
    const a = st.accounts[id];
    if (!meta || !a) return { ok: false, error: '未绑定该平台账号' };
    if (!a.cookie) { a.status = 'unbound'; save(st); return { ok: true, status: 'unbound', note: '没有 Cookie，无法检查' }; }
    const url = opts.keepalive ? (meta.home || meta.check) : (meta.check || meta.home);
    let status = 'unknown', note = '', httpStatus = 0;
    try {
      const res = await fetch(url, {
        headers: { Cookie: a.cookie, 'User-Agent': UA, 'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' },
        redirect: 'follow', signal: AbortSignal.timeout(15000),
      });
      httpStatus = res.status;
      const text = await res.text().catch(() => '');
      if (id === 'bilibili') {
        try {
          const j = JSON.parse(text);
          if (res.ok && j && j.data && j.data.isLogin) { status = 'online'; note = `nav isLogin=true（${j.data.uname || '用户'}）`; }
          else { status = 'expired'; note = `nav 返回 code=${j && j.code}（未登录/SESSDATA 失效）`; }
        } catch { status = res.ok ? 'unknown' : 'expired'; note = `nav 返回 HTTP ${httpStatus}，非 JSON`; }
      } else if (id === 'xiaohongshu') {
        // 小红书整页 HTML 里本来就带 login 字样的 JS，不能按“页面含 login”判未登录。
        // 登录态写在页面的初始状态里：user.loggedIn=true，且笔记里的 guest=false。
        const loggedIn = /"loggedIn"\s*:\s*true/.test(text);
        const loggedOut = /"loggedIn"\s*:\s*false/.test(text);
        if (res.ok && loggedIn) { status = 'online'; note = '页面 loggedIn=true（已登录）'; }
        else if (loggedOut) { status = 'expired'; note = '页面 loggedIn=false（未登录）'; }
        else { status = 'unknown'; note = `HTTP ${httpStatus}，页面没有找到 loggedIn 标记`; }
      } else if (res.status === 401 || res.status === 403) {
        status = 'expired'; note = `HTTP ${httpStatus}：被拒（可能需要重新登录或站点风控）`;
      } else if (res.ok) {
        const lower = text.slice(0, 5000).toLowerCase();
        const hit = LOGIN_WORDS.find(w => lower.includes(w));
        const loc = res.url || '';
        if (/\/login|\/signin|passport\.|\/account\/login/i.test(loc)) { status = 'expired'; note = `被重定向到登录页（${loc.slice(0, 80)}）`; }
        else if (hit && id !== 'zhihu' && id !== 'douyin') { status = 'unknown'; note = `HTTP ${httpStatus}，页面含“${hit}”字样 → 可能未登录（启发式）`; }
        else { status = 'online'; note = `HTTP ${httpStatus}，会话心跳成功（启发式：页面无登录提示）`; }
      } else { status = 'unknown'; note = `HTTP ${httpStatus}`; }
    } catch (e) {
      status = a.status === 'online' ? 'unknown' : (a.status || 'unknown');
      note = '请求失败：' + String(e && e.message ? e.message : e).slice(0, 120);
    }
    a.status = status; a.lastHttp = httpStatus; a.lastNote = note; a.lastCheck = nowISO();
    if (opts.keepalive) a.lastKeepAlive = nowISO();
    save(st);
    return { ok: true, id, status, note, http: httpStatus };
  }

  async function checkMany(st, ids, opts = {}) {
    const out = [];
    for (const id of ids) {
      if (!st.accounts[id]) continue;
      out.push(await checkOne(st, id, opts));
      if (ids.length > 1) await new Promise(r => setTimeout(r, 1200));
    }
    return out;
  }

  function idsDue(st) {
    if (!st.auto.enabled) return [];
    const hours = Number(st.auto.intervalHours) || 12;
    const cutoff = Date.now() - hours * 3600 * 1000;
    return Object.entries(st.accounts).filter(([id, a]) => a && a.enabled !== false && a.cookie && (!a.lastKeepAlive || new Date(a.lastKeepAlive).getTime() < cutoff)).map(([id]) => id);
  }

  async function act(args = {}) {
    const action = String(args.action || 'list');
    const st = load();
    const id = args.platform ? String(args.platform) : '';
    const out = (x) => x;
    switch (action) {
      case 'list':
        return sanitize(st);
      case 'add': {
        if (!id) return { error: '缺少 platform' };
        const meta = cat.get(id) || (st.custom || []).find(c => c.id === id);
        if (!meta) return { error: '未知平台：' + id };
        const prev = st.accounts[id] || {};
        st.accounts[id] = { ...prev, platform: id, label: String(args.label || prev.label || meta.name), cookie: typeof args.cookie === 'string' && args.cookie.trim() ? args.cookie.trim() : (prev.cookie || ''), enabled: true, status: prev.status || (args.cookie ? 'unknown' : 'unbound'), lastNote: '已保存 Cookie，点“检查”验证' };
        save(st);
        return { ok: true, account: sanitize(st).accounts[id], saved: true };
      }
      case 'remove': { if (st.accounts[id]) { delete st.accounts[id]; save(st); return { ok: true, removed: id }; } return { error: '未绑定：' + id }; }
      case 'check': {
        const ids = id ? [id] : Object.keys(st.accounts);
        const results = await checkMany(st, ids, {});
        return { ok: true, results, state: sanitize(st) };
      }
      case 'keepalive': {
        const ids = id ? [id] : Object.keys(st.accounts);
        const results = await checkMany(st, ids, { keepalive: true });
        return { ok: true, results, state: sanitize(st) };
      }
      case 'mark_checkin': {
        if (!st.accounts[id]) return { error: '未绑定：' + id };
        st.accounts[id].lastCheckinDay = todayKey(); save(st);
        return { ok: true, state: sanitize(st) };
      }
      case 'set_auto': {
        if (typeof args.enabled === 'boolean') st.auto.enabled = args.enabled;
        const h = Number(args.intervalHours); if (Number.isFinite(h) && h >= 1 && h <= 168) st.auto.intervalHours = Math.round(h);
        save(st); return { ok: true, state: sanitize(st) };
      }
      case 'add_custom': {
        const nm = String(args.name || '').trim(); const home = String(args.home || '').trim();
        if (!nm || !home) return { error: '自定义平台需要名称和主页 URL' };
        const cid = 'custom-' + Date.now().toString(36);
        st.custom.push({ id: cid, name: nm, group: String(args.group || '自定义'), home, check: home, checkin: home, hint: String(args.hint || '自定义平台') });
        save(st); return { ok: true, state: sanitize(st) };
      }
      case 'fetch': {
        const rawUrl = String(args.url || '');
        let u; try { u = new URL(rawUrl); } catch { return { error: 'url 无效' }; }
        if (!/^https?:$/.test(u.protocol)) return { error: '只支持 http/https' };
        const a = st.accounts[id]; const meta = cat.get(id) || (st.custom || []).find(c => c.id === id);
        if (!meta || !a) return { error: '账号未绑定：' + id + '（先在设置→账号保活里绑定 Cookie，或从浏览器导入）' };
        if (!a.cookie) return { error: '没有保存 Cookie，无法用登录态访问：' + id };
        const allowed = new Set();
        for (const x of [meta.home, meta.check, meta.checkin, ...(meta.allow || [])]) { try { allowed.add(new URL(x).hostname.replace(/^www\./, '')); } catch { /* skip */ } }
        const host = u.hostname.replace(/^www\./, '');
        const okHost = [...allowed].some(h => host === h || host.endsWith('.' + h) || h.endsWith('.' + host));
        if (!okHost) return { error: '该 URL 不属于平台 ' + id + ' 的域名：' + host + '（只允许用该平台 Cookie 访问它自己的域）' };
        try {
          const res = await fetch(u.href, { headers: { Cookie: a.cookie, 'User-Agent': UA, 'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.6' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
          const text = await res.text();
          const title = ((text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim().slice(0, 120);
          a.lastCheck = nowISO(); a.lastNote = 'fetch ' + res.status + ' ' + u.hostname; save(st);
          const max = Number(args.maxChars) || 6000;
          const body = text.length > max ? text.slice(0, max) + '\n…[截断]' : text;
          return { ok: true, platform: id, url: u.href, status: res.status, finalUrl: res.url, title, length: text.length, text: body };
        } catch (e) { return { error: '请求失败：' + String(e && e.message ? e.message : e) }; }
      }
      case 'login_start':
        return startLogin(st, id);
      case 'login_status':
        return loginStatus(st, id);
      case 'login_force':
        return forceLogin(st, id);
      case 'login_cancel':
        await closeLoginSession(id, true);
        return { ok: true, platform: id, status: 'closed', note: '已关闭登录窗口（未保存登录态）' };
      default:
        return { error: '未知动作：' + action };
    }
  }

  // --- 1) agent tool ---------------------------------------------------------
  const tool = {
    name: 'account_keeper',
    description: '账号保活统一管理（视频平台 + 阅读/写作平台）：action=list 看状态；login_start 打开平台登录窗口并在登录后自动读取 Cookie（推荐）；login_status 查询登录窗口状态；login_force 按用户确认直接读取并保存当前登录窗口 Cookie；login_cancel 关闭登录窗口；add 手动绑定 Cookie；remove 移除；check 检查登录；keepalive 保活心跳；fetch 用该平台已保存的登录态读取它自己域名下的页面（platform+url）；set_auto 设自动保活；add_custom 加自定义平台。Cookie 只存本机，不进知识库。',
    parameters: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'add', 'remove', 'check', 'keepalive', 'fetch', 'set_auto', 'add_custom', 'login_start', 'login_status', 'login_force', 'login_cancel'] }, platform: { type: 'string' }, cookie: { type: 'string' }, label: { type: 'string' }, enabled: { type: 'boolean' }, intervalHours: { type: 'number' }, url: { type: 'string' }, maxChars: { type: 'number' }, name: { type: 'string' }, home: { type: 'string' }, group: { type: 'string' } }, required: ['action'], additionalProperties: false },
    output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => [{ type: 'text', text: JSON.stringify(v).slice(0, 12000) }] },
    async execute(args) {
      const r = await act(args || {});
      if (r && r.error) return { error: r.error };
      return r;
    },
  };
  ctx.tools.register(tool);

  // --- 2) HTTP route used by the Settings page ------------------------------
  const routePath = String(cfg.routePath || DEFAULTS.routePath).replace(/\/$/, '');
  const disposeRoute = ctx.webServer.register({
    kind: 'prefix', path: routePath, auth: 'required',
    // Current dsh-host-webserver only lets `resource` routes answer GET/HEAD
    // (any other method gets 405 before the handler runs). The Settings page
    // POSTs JSON here, so this route must be a raw `handler` route.
    handler: async (req, res) => {
      const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
      const json = (status, value, extra = {}) => {
        res.writeHead(status, { ...headers, ...extra });
        res.end(JSON.stringify(value));
      };
      try {
        const target = new URL(req.url || '/', 'http://x');
        if (req.method === 'GET' && (target.pathname.endsWith('/ping') || target.searchParams.has('ping'))) return json(200, { ok: true, plugin: name, route: routePath });
        if (req.method !== 'POST') return json(405, { error: 'POST only' }, { allow: 'GET, HEAD, POST' });
        const chunks = [];
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
        const r = await act(body || {});
        return json(200, r);
      } catch (e) {
        if (!res.headersSent) return json(500, { error: String(e && e.message ? e.message : e) });
        try { res.end(); } catch { /* ignore */ }
      }
    },
  });
  ctx.effect?.(() => () => { try { disposeRoute && disposeRoute(); } catch { /* ignore */ } });

  // --- 3) auto keep-alive timer --------------------------------------------
  let tickBusy = false;
  async function autoTick() {
    if (tickBusy) return;
    tickBusy = true;
    try {
      const st = load();
      const due = idsDue(st);
      if (due.length) await checkMany(st, due, { keepalive: true });
    } catch { /* keep the timer alive */ } finally { tickBusy = false; }
  }
  const timer = setInterval(() => { autoTick().catch(() => {}); }, 30 * 60 * 1000);
  if (timer.unref) timer.unref();
  ctx.effect?.(() => () => { try { clearInterval(timer); } catch { /* ignore */ } });
  // unload 时关掉所有登录窗口，避免留下孤儿浏览器进程。
  ctx.effect?.(() => () => {
    for (const id of [...loginSessions.keys()]) { closeLoginSession(id, true).catch(() => {}); }
  });
  // expose for verification (not a public API)
  ctx.provide?.('accountKeeper', { act, autoTick, catalog: CATALOG, stateFile });
}
