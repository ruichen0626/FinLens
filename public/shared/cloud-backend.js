import { cloudConfig } from '../cloud-config.js';

// Local Node.js keeps its SQLite service; the deployed GitHub site uses Supabase.
export const usesCloudBackend = Boolean(cloudConfig.url && cloudConfig.publishableKey && cloudConfig.hosts?.includes(globalThis.location?.hostname));

export function validateCloudConfig(config) {
  const url = new URL(config.url);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co') || url.username || url.password) throw new Error('Supabase 專案網址不正確。');
  const key = config.publishableKey;
  if (typeof key !== 'string' || !key) throw new Error('請填寫 Supabase 公開金鑰。');
  let role;
  if (key.split('.').length === 3) {
    try { role = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; } catch { /* Invalid keys are rejected by Supabase. */ }
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') throw new Error('網站只能使用 publishable 或 anon 公開金鑰，不能使用管理金鑰。');
  return url.origin;
}

function resultOf(result) {
  if (result.error) {
    const code = result.error.code;
    if (code === 'invalid_credentials') throw new Error('電子郵件或密碼不正確。');
    if (code === 'email_not_confirmed') throw new Error('請先完成電子郵件驗證，再登入。');
    if (code === 'over_email_send_rate_limit') throw new Error('驗證信寄送次數已達上限，請稍後再試。');
    throw new Error(result.error.message || '雲端服務暫時無法連線，請稍後重試。');
  }
  return result.data;
}

// The client can request operations; PostgreSQL RLS and the save RPC enforce ownership.
export function createSupabaseBackend({ client, getCompany = () => undefined, returnURL = () => `${location.origin}${location.pathname}` }) {
  async function sessionUser(required = false) {
    const session = resultOf(await client.auth.getSession())?.session;
    if (!session?.user && required) throw new Error('請先登入，再保存或查看個人資料。');
    return session?.user || null;
  }
  async function profile(user) {
    if (!user) return null;
    const row = resultOf(await client.from('finlens_profiles').select('id,username,email,name,default_year').eq('id', user.id).single());
    if (!row) throw new Error('會員資料尚未建立，請確認資料庫初始化已完成。');
    return row;
  }
  return {
    async request(path, method = 'GET', body = {}) {
      if (path === '/session') return { user: await profile(await sessionUser()) };
      if ((path === '/register' || path === '/login') && method === 'POST') {
        const email = String(body.username || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('請填寫有效的電子郵件。');
        const credentials = { email, password: body.password };
        const data = resultOf(await (path === '/register'
          ? client.auth.signUp({ ...credentials, options: { emailRedirectTo: returnURL() } })
          : client.auth.signInWithPassword(credentials)));
        if (!data.session) return { user: null, confirmationRequired: true };
        return { user: await profile(data.user) };
      }
      if (path === '/logout' && method === 'POST') { resultOf(await client.auth.signOut({ scope: 'local' })); return { ok: true }; }
      if (path.startsWith('/quote?')) {
        const code = new URLSearchParams(path.split('?')[1]).get('code');
        const listed = getCompany(code)?.market === '上市';
        return { available: false, reason: '目前未啟用交易所行情代理，可繼續進行財報分析。', source: listed ? '臺灣證券交易所' : '證券櫃檯買賣中心', url: listed ? 'https://www.twse.com.tw/' : 'https://www.tpex.org.tw/', updatedAt: new Date().toISOString() };
      }
      const user = await sessionUser(true);
      if (path === '/library' && method === 'GET') {
        const [reports, watchlist] = await Promise.all([
          client.from('finlens_reports').select('*,analysis_runs:finlens_analysis_runs(*)').eq('user_id', user.id).order('created_at', { ascending: false }),
          client.from('finlens_watchlist').select('company_code,created_at').eq('user_id', user.id).order('created_at', { ascending: false })
        ]);
        return {
          reports: resultOf(reports).map(row => ({ ...row, companies: getCompany(row.company_code), analysis_runs: row.analysis_runs.sort((a, b) => b.analyzed_at.localeCompare(a.analyzed_at)) })),
          watchlist: resultOf(watchlist).map(row => ({ ...row, companies: getCompany(row.company_code) }))
        };
      }
      if (path === '/reports' && method === 'POST') {
        const fields = ['company_code', 'report_year', 'filename', 'document_hash', 'document_type', 'model_version', 'decision_score', 'classification', 'characters', 'analyzed_at', 'duration_ms', 'features', 'matched_features'];
        const summary = Object.fromEntries(fields.map(field => [field, body[field]]));
        const id = resultOf(await client.rpc('finlens_save_analysis', { p_report: summary }));
        return { id };
      }
      if (/^\/reports\/[a-f0-9-]{36}$/.test(path) && method === 'DELETE') {
        const rows = resultOf(await client.from('finlens_reports').delete().eq('id', path.split('/').at(-1)).eq('user_id', user.id).select('id'));
        if (!rows.length) throw new Error('找不到這筆分析紀錄。');
        return { ok: true };
      }
      if (path === '/watchlist' && method === 'POST') {
        if (!getCompany(body.code) || typeof body.watch !== 'boolean') throw new Error('追蹤資料不正確。');
        resultOf(await (body.watch
          ? client.from('finlens_watchlist').upsert({ user_id: user.id, company_code: body.code }, { onConflict: 'user_id,company_code', ignoreDuplicates: true })
          : client.from('finlens_watchlist').delete().eq('user_id', user.id).eq('company_code', body.code)));
        return { ok: true };
      }
      if (path === '/profile' && method === 'PUT') {
        const name = String(body.name || '').trim(); const email = String(body.email || '').trim();
        if (!name || name.length > 40 || !Number.isInteger(body.default_year) || body.default_year < 1900 || body.default_year > 2100) throw new Error('請填寫顯示名稱與有效年度。');
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('電子郵件格式不正確。');
        const row = resultOf(await client.from('finlens_profiles').update({ name, email, default_year: body.default_year }).eq('id', user.id).select('id,username,email,name,default_year').single());
        return { user: row };
      }
      throw new Error('找不到這項功能。');
    }
  };
}

export function createCloudBackend(options) {
  if (!usesCloudBackend) return null;
  validateCloudConfig(cloudConfig);
  let backend;
  return {
    async request(...args) {
      backend ||= import('../vendor/supabase/client.mjs').then(({ createClient }) => createSupabaseBackend({
        ...options,
        client: createClient(cloudConfig.url, cloudConfig.publishableKey, { auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } })
      }));
      return (await backend).request(...args);
    }
  };
}
