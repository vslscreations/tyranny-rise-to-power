const productionOrigin = 'https://vslscreations.github.io';
const testProjectUrl = 'https://lbudrtbplhztjsazbito.supabase.co';
const testOrigins = new Set(['http://localhost:8787', 'http://127.0.0.1:8787']);

function json(status, payload, origin) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store, max-age=0',
    'Pragma': 'no-cache',
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'authorization, apikey, x-client-info, content-type';
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(payload), { status, headers });
}

function validateTecUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && url.hostname.endsWith('.ts.net') && !url.port &&
      url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function createTecMobileUrlHandler({ createClient, env }) {
  const isAllowedOrigin = (origin) => origin === productionOrigin ||
    (env('SUPABASE_URL') === testProjectUrl && testOrigins.has(origin));
  return async (req) => {
    const origin = req.headers.get('Origin');
    if (req.method === 'OPTIONS') {
      if (!origin || !isAllowedOrigin(origin)) return json(403, { error: 'Forbidden.' });
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
          'Access-Control-Max-Age': '600',
          'Vary': 'Origin',
        },
      });
    }
    if (!origin || !isAllowedOrigin(origin)) return json(403, { error: 'Forbidden.' });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' }, origin);
    try {
      if (new URL(req.url).search) return json(400, { error: 'Invalid request.' }, origin);
    } catch {
      return json(400, { error: 'Invalid request.' }, origin);
    }

    let body;
    try { body = await req.json(); } catch { return json(400, { error: 'Invalid request.' }, origin); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0) {
      return json(400, { error: 'Invalid request.' }, origin);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return json(401, { error: 'Authentication required.' }, origin);

    const supabaseUrl = env('SUPABASE_URL');
    const anonKey = env('SUPABASE_ANON_KEY');
    if (!supabaseUrl || !anonKey) return json(503, { error: 'Service unavailable.' }, origin);
    try {
      const client = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: `Bearer ${tokenMatch[1]}` } },
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data: { user } = {}, error: authError } = await client.auth.getUser();
      if (authError || !user) return json(401, { error: 'Authentication required.' }, origin);
      const { data: isOwner, error: ownerError } = await client.rpc('is_owner_for_authenticated_user');
      if (ownerError || isOwner !== true) return json(403, { error: 'Owner access required.' }, origin);

      const target = env('TEC_MOBILE_URL');
      if (!target || !validateTecUrl(target)) return json(503, { error: 'Service unavailable.' }, origin);
      return json(200, { url: target }, origin);
    } catch {
      return json(503, { error: 'Service unavailable.' }, origin);
    }
  };
}
