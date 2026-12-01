// TEST-ONLY stand-in for supabase-js: a signed-in session and table reads from window.MOCK_DB.
(function () {
  const db = () => window.MOCK_DB || {};
  const chain = (table) => {
    const q = { table, filters: [] };
    const result = () => {
      let rows = (db()[table] || []).slice();
      for (const [kind, col, val] of q.filters) {
        if (kind === 'eq') rows = rows.filter((r) => r[col] === val);
        if (kind === 'in') rows = rows.filter((r) => val.includes(r[col]));
      }
      return { data: q.single ? rows[0] || null : rows, error: null };
    };
    const api = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return (res, rej) => Promise.resolve(result()).then(res, rej);
        if (prop === 'eq' || prop === 'in') return (col, val) => { q.filters.push([prop, col, val]); return api; };
        if (prop === 'single' || prop === 'maybeSingle') return () => { q.single = true; return api; };
        return () => api;
      },
    });
    return api;
  };
  const session = () => (window.MOCK_USER ? { user: { id: window.MOCK_USER, email: 'citizen@test.local' }, access_token: 'mock' } : null);
  window.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session: session() }, error: null }),
      getUser: async () => ({ data: { user: session()?.user || null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({ error: null }),
    },
    from: (t) => chain(t),
    rpc: async () => ({ data: null, error: { code: 'MOCK', message: 'not available in the harness' } }),
    channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe: async () => 'ok', send: async () => 'ok' }; return c; },
    removeChannel: async () => 'ok',
    storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: '' } }) }) },
    functions: { invoke: async () => ({ data: null, error: null }) },
  }) };
  window.TYRANNY_SUPABASE_CONFIG = { url: 'https://mock.invalid', anonKey: 'mock' };
})();
