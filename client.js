/* dsh-account-keeper — Settings page "账号保活" (Client half) */
window.__ModuleLoader__.load({
  id: '@local/dsh-account-keeper',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useMemo } = React;

    const API = '/api/account-keeper';
    const COLORS = {
      green: 'var(--dsw-alias-status-success, #1a9e5c)',
      amber: 'var(--dsw-alias-status-warning, #c98a00)',
      red: 'var(--dsw-alias-status-error, #d64545)',
      grey: 'var(--dsw-alias-text-secondary, #8a8f98)',
      accent: 'var(--dsw-alias-brand-primary, #3b7ddd)',
    };
    const BORDER = '1px solid var(--dsw-alias-border-color, rgba(127,127,127,.28))';
    const CARD_BG = 'var(--dsw-alias-bg-secondary, rgba(127,127,127,.07))';
    const BTN = { padding: '4px 10px', borderRadius: 6, border: BORDER, background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 12, lineHeight: 1.5 };
    const BTN_PRIMARY = { ...BTN, background: COLORS.accent, borderColor: COLORS.accent, color: '#fff' };

    async function api(payload) {
      const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload || {}) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j && j.error ? j.error : 'HTTP ' + r.status);
      if (j && j.error) throw new Error(j.error);
      return j;
    }
    function fmt(iso) {
      if (!iso) return '—';
      try { const d = new Date(iso); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; } catch { return '—'; }
    }
    function statusInfo(status) {
      switch (status) {
        case 'online': return { text: '在线', color: COLORS.green };
        case 'expired': return { text: '需重新登录', color: COLORS.red };
        case 'unknown': return { text: '待确认', color: COLORS.amber };
        default: return { text: '未绑定', color: COLORS.grey };
      }
    }
    function pill(text, color) {
      return h('span', { style: { display: 'inline-block', padding: '1px 8px', borderRadius: 999, fontSize: 11, lineHeight: 1.6, border: `1px solid ${color}`, color } }, text);
    }

    function AccountKeeperPage() {
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const [msg, setMsg] = useState('');
      const [busy, setBusy] = useState('');
      const [editing, setEditing] = useState({});
      const [draft, setDraft] = useState({});
      const [showAdd, setShowAdd] = useState(false);
      const [newPlat, setNewPlat] = useState({ name: '', home: '', group: '自定义' });
      const [intervalH, setIntervalH] = useState(12);
      const [login, setLogin] = useState(null);

      const refresh = useCallback(async () => {
        try { const d = await api({ action: 'list' }); setData(d); setIntervalH(d.auto && d.auto.intervalHours ? d.auto.intervalHours : 12); setError(''); }
        catch (e) { setError('无法连接账号保活服务（Host 半边可能未加载）：' + (e.message || e)); }
      }, []);
      useEffect(() => { refresh(); }, [refresh]);

      const loginPlatform = login && login.platform;
      const loginState = login && login.status;
      useEffect(() => {
        if (!loginPlatform || loginState === 'saved' || loginState === 'closed' || loginState === 'idle') return;
        let stop = false;
        const tick = async () => {
          try {
            const r = await api({ action: 'login_status', platform: loginPlatform });
            if (stop) return;
            if (r.status === 'saved') {
              setLogin(prev => prev ? { ...prev, status: 'saved', note: r.note || '已读取登录态' } : prev);
              setMsg('已自动读取登录 Cookie 并绑定');
              if (r.state) setData(r.state); else await refresh();
            } else {
              setLogin(prev => prev ? { ...prev, status: r.status, note: r.note || prev.note, cookieCount: r.cookieCount, lastError: r.lastError } : prev);
            }
          } catch (e) {
            if (!stop) setLogin(prev => prev ? { ...prev, status: 'error', note: e.message || String(e) } : prev);
          }
        };
        const t = setInterval(tick, 2000);
        tick();
        return () => { stop = true; clearInterval(t); };
      }, [loginPlatform, loginState, refresh]);

      const run = useCallback(async (payload, okText) => {
        setBusy(payload.action + (payload.platform || '')); setMsg(''); setError('');
        try {
          const r = await api(payload);
          if (r && r.state) setData(r.state); else await refresh();
          setMsg(okText || '完成');
          return r;
        } catch (e) { setError(e.message || String(e)); return null; }
        finally { setBusy(''); }
      }, [refresh]);

      const groups = useMemo(() => {
        if (!data) return [];
        const order = ['视频平台', '阅读平台', '自定义'];
        const m = new Map();
        for (const p of data.catalog) { const g = order.includes(p.group) ? p.group : '自定义'; if (!m.has(g)) m.set(g, []); m.get(g).push(p); }
        return order.filter(g => m.has(g)).map(g => ({ name: g, items: m.get(g) }));
      }, [data]);

      if (!data) {
        return h('div', { style: { padding: 24, maxWidth: 960, margin: '0 auto' } },
          h('h2', { style: { margin: '0 0 6px', fontSize: 18 } }, '账号保活 · 统一管理'),
          error ? h('div', { style: { color: COLORS.red, marginTop: 12 } }, error) : h('div', { style: { color: COLORS.grey, marginTop: 12 } }, '正在加载…'));
      }

      const accs = data.accounts || {};
      const total = data.catalog.length;
      const bound = data.catalog.filter(p => accs[p.id] && accs[p.id].hasCookie).length;
      const online = data.catalog.filter(p => accs[p.id] && accs[p.id].status === 'online').length;
      const expired = data.catalog.filter(p => accs[p.id] && accs[p.id].status === 'expired').length;


      const saveAccount = async (p) => {
        const d = editing[p.id] || {};
        if (!d.cookie || !String(d.cookie).trim()) { setError('请粘贴该平台的 Cookie（浏览器开发者工具 → Network → 请求头 Cookie）'); return; }
        const r = await run({ action: 'add', platform: p.id, cookie: d.cookie.trim(), label: (d.label || '').trim() || p.name }, '已保存 Cookie（只存本机，未进知识库）');
        if (r) { setEditing(s => { const n = { ...s }; delete n[p.id]; return n; }); await run({ action: 'check', platform: p.id }, '已保存并检查'); }
      };

      const startLogin = async (p) => {
        setLogin({ platform: p.id, name: p.name, status: 'starting', note: '正在打开浏览器登录窗口…' });
        const r = await run({ action: 'login_start', platform: p.id }, '已打开登录窗口');
        if (r) setLogin({ platform: p.id, name: p.name, status: r.status || 'waiting', note: r.note || '', loginUrl: r.loginUrl });
        else setLogin(null);
      };

      const cancelLogin = async () => {
        if (!login) return;
        await run({ action: 'login_cancel', platform: login.platform }, '已关闭登录窗口');
        setLogin(null);
      };

      const renderRow = (p) => {
        const a = accs[p.id];
        const boundRow = !!(a && a.hasCookie);
        const st = statusInfo(a ? a.status : 'unbound');

        const ed = editing[p.id];
        return h('div', { key: p.id, style: { border: BORDER, borderRadius: 10, padding: '10px 12px', marginBottom: 8, background: CARD_BG } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 13 } }, p.name),
            boundRow && a.label && a.label !== p.name ? h('span', { style: { fontSize: 11, color: COLORS.grey } }, '（' + a.label + '）') : null,
            pill(st.text, st.color),

            h('span', { style: { flex: 1 } }),
            boundRow
              ? h('span', null,
                  h('button', { style: BTN, disabled: !!busy, onClick: () => run({ action: 'check', platform: p.id }, '检查完成') }, busy === 'check' + p.id ? '检查中…' : '检查'),
                  ' ', h('button', { style: BTN, disabled: !!busy, onClick: () => run({ action: 'keepalive', platform: p.id }, '保活心跳已发') }, busy === 'keepalive' + p.id ? '保活中…' : '保活'),
                  ' ', h('button', { style: BTN, onClick: () => window.open(p.home, '_blank', 'noopener') }, '打开主页'),
                  ' ', h('button', { style: { ...BTN, borderColor: COLORS.accent, color: COLORS.accent }, disabled: !!busy, onClick: () => startLogin(p) }, '重新登录'),

                  ' ', h('button', { style: { ...BTN, color: COLORS.red }, onClick: () => run({ action: 'remove', platform: p.id }, '已移除绑定（Cookie 已删）') }, '移除'))
              : h('span', null,
                  h('button', { style: BTN_PRIMARY, disabled: !!busy, onClick: () => startLogin(p) }, busy === 'login_start' + p.id ? '打开中…' : '登录并自动绑定'),
                  ' ', h('button', { style: BTN, onClick: () => setEditing(s => ({ ...s, [p.id]: { label: '', cookie: '' } })) }, '手动粘贴')),
            h('span', { style: { flexBasis: '100%', fontSize: 11, color: COLORS.grey, marginTop: 2 } }, p.hint || '')),
          boundRow ? h('div', { style: { fontSize: 11, color: COLORS.grey, marginTop: 4 } },
            `上次检查 ${fmt(a.lastCheck)} ｜ 上次保活 ${fmt(a.lastKeepAlive)} ｜ Cookie 尾号 ${a.cookieTail || '—'}${a.lastNote ? ' ｜ ' + a.lastNote : ''}`) : null,
          login && login.platform === p.id ? h('div', { style: { marginTop: 8, padding: '8px 10px', border: `1px solid ${COLORS.accent}`, borderRadius: 8, background: 'rgba(59,125,221,.08)' } },
            h('div', { style: { fontSize: 12, fontWeight: 600, color: COLORS.accent } },
              login.status === 'saved' ? '✓ 已读取登录态（窗口保持打开）' : login.status === 'error' ? '登录窗口出错' : '登录窗口已打开，请在弹出的浏览器里完成登录'),
            h('div', { style: { fontSize: 11, color: COLORS.grey, marginTop: 3 } },
              (login.note || '登录成功后会自动读取 Cookie，不用手动复制。') + (login.cookieCount ? ` ｜ 已捕获 ${login.cookieCount} 个 Cookie` : '')),
            h('div', { style: { marginTop: 6 } },
              h('button', { style: BTN, onClick: async () => {
                const r = await api({ action: 'login_status', platform: p.id }).catch(e => ({ error: e.message }));
                if (r && r.status === 'saved') { setLogin(prev => ({ ...prev, status: 'saved', note: r.note })); setMsg('已自动读取登录 Cookie 并绑定'); if (r.state) setData(r.state); else await refresh(); }
                else setMsg(r && r.note ? r.note : '还没读到登录态，请先在浏览器窗口完成登录');
              } }, '我已完成，立即读取'),
              ' ', h('button', { style: BTN, onClick: async () => {
                const r = await api({ action: 'login_force', platform: p.id }).catch(e => ({ error: e.message }));
                if (r && r.status === 'saved') { setLogin(prev => ({ ...prev, status: 'saved', note: r.note })); setMsg('已按你的确认保存登录 Cookie'); if (r.state) setData(r.state); else await refresh(); }
                else setError(r && r.error ? r.error : '读取失败');
              } }, login.status === 'saved' ? '重新读取并保存' : '我已登录，直接绑定'),
              ' ', h('button', { style: BTN, onClick: cancelLogin }, '关闭登录窗口'))) : null,
          ed ? h('div', { style: { marginTop: 8, paddingTop: 8, borderTop: BORDER } },
            h('div', { style: { fontSize: 11, color: COLORS.grey, marginBottom: 4 } }, '手动方式（备用）：浏览器登录该站 → F12 → Network → 任意请求 → Request Headers 里的 Cookie 整段粘贴（只保存在本机数据目录，不进知识库）'),
            h('input', { placeholder: '备注名（可选，如：主号）', value: ed.label || '', onChange: e => setEditing(s => ({ ...s, [p.id]: { ...s[p.id], label: e.target.value } })), style: { width: 200, padding: '4px 8px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontSize: 12, marginRight: 6 } }),
            h('button', { style: { ...BTN, borderColor: COLORS.accent, color: COLORS.accent }, onClick: () => { const w = window; w.__akClip = null; if (navigator.clipboard && navigator.clipboard.readText) { navigator.clipboard.readText().then(t => setEditing(s => ({ ...s, [p.id]: { ...s[p.id], cookie: t } }))).catch(() => {}); } } }, '从剪贴板读'),
            h('textarea', { rows: 2, placeholder: 'Cookie: ...', value: ed.cookie || '', onChange: e => setEditing(s => ({ ...s, [p.id]: { ...s[p.id], cookie: e.target.value } })), style: { width: '100%', boxSizing: 'border-box', marginTop: 6, padding: '6px 8px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontFamily: 'monospace', fontSize: 11 } }),
            h('div', { style: { marginTop: 6 } },
              h('button', { style: BTN_PRIMARY, disabled: !!busy, onClick: () => saveAccount(p) }, '保存并检查'),
              ' ', h('button', { style: BTN, onClick: () => setEditing(s => { const n = { ...s }; delete n[p.id]; return n; }) }, '取消'))) : null);
      };

      return h('div', { style: { padding: '20px 24px 48px', maxWidth: 980, margin: '0 auto', fontSize: 13, lineHeight: 1.65 } },
        h('h2', { style: { margin: '0 0 4px', fontSize: 19 } }, '账号保活 · 统一管理'),
        h('div', { style: { color: COLORS.grey, fontSize: 12, marginBottom: 12 } }, '点“登录并自动绑定”会为这个平台单独弹出一个浏览器登录窗口：你在里面扫码/登录，插件自动读取登录 Cookie，不用再手动复制。Cookie 只存在本机数据目录，不进知识库；插件不能保证平台永不掉线。（AI 免费额度/签到用其他插件）'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 } },
          pill(`已绑定 ${bound}/${total}`, COLORS.accent), pill(`在线 ${online}`, COLORS.green), pill(`需重新登录 ${expired}`, expired ? COLORS.red : COLORS.grey)),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
          h('button', { style: BTN_PRIMARY, disabled: !!busy, onClick: () => run({ action: 'check' }, '全部检查完成') }, busy === 'check' ? '检查中…' : '全部检查'),
          h('button', { style: BTN, disabled: !!busy, onClick: () => run({ action: 'keepalive' }, '全部保活完成') }, busy === 'keepalive' ? '保活中…' : '全部保活'),
          h('button', { style: BTN, onClick: refresh }, '刷新'),
          h('span', { style: { flex: 1 } }),
          h('label', { style: { fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 } },
            h('input', { type: 'checkbox', checked: !!(data.auto && data.auto.enabled), onChange: e => run({ action: 'set_auto', enabled: e.target.checked }, e.target.checked ? '自动保活已开' : '自动保活已关') }), '自动保活'),
          h('input', { type: 'number', min: 1, max: 168, value: intervalH, onChange: e => setIntervalH(Number(e.target.value) || 12), style: { width: 54, padding: '3px 6px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontSize: 12 } }),
          h('span', { style: { fontSize: 12 } }, '小时一次'),
          h('button', { style: BTN, onClick: () => run({ action: 'set_auto', intervalHours: intervalH }, '间隔已保存') }, '保存间隔')),
        msg ? h('div', { style: { color: COLORS.green, fontSize: 12, marginBottom: 8 } }, msg) : null,
        error ? h('div', { style: { color: COLORS.red, fontSize: 12, marginBottom: 8 } }, error) : null,
        groups.map(g => h('div', { key: g.name, style: { marginTop: 14 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: COLORS.grey, marginBottom: 6, letterSpacing: 0.5 } }, g.name),
          g.items.map(renderRow))),
        h('div', { style: { marginTop: 16 } },
          h('button', { style: BTN, onClick: () => setShowAdd(v => !v) }, showAdd ? '收起自定义平台' : '＋ 添加自定义平台'),
          showAdd ? h('div', { style: { marginTop: 8, border: BORDER, borderRadius: 10, padding: 10, background: CARD_BG } },
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h('input', { placeholder: '名称（如：豆瓣阅读）', value: newPlat.name, onChange: e => setNewPlat(s => ({ ...s, name: e.target.value })), style: { padding: '4px 8px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontSize: 12 } }),
              h('input', { placeholder: '主页 URL（https://…）', value: newPlat.home, onChange: e => setNewPlat(s => ({ ...s, home: e.target.value })), style: { flex: 1, minWidth: 220, padding: '4px 8px', border: BORDER, borderRadius: 6, background: 'transparent', color: 'inherit', fontSize: 12 } }),
              h('button', { style: BTN_PRIMARY, onClick: () => run({ action: 'add_custom', name: newPlat.name, home: newPlat.home, group: newPlat.group }, '自定义平台已添加').then(r => { if (r) { setNewPlat({ name: '', home: '', group: '自定义' }); setShowAdd(false); } }) }, '添加'))) : null),
        h('div', { style: { marginTop: 16, fontSize: 11, color: COLORS.grey } }, '说明：多数平台的“在线”为启发式判断（请求成功且页面无登录提示 / 未跳转登录页），仅哔哩哔哩用 nav 接口 isLogin 校验。只做登录保活与心跳；AI 免费额度签到由其他插件负责。'));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'account-keeper', order: 35, label: () => '账号保活',
        }, AccountKeeperPage));
      },
    };
  },
});
