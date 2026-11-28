// iMap Phase 6 world clock — database tests (PGlite). Migration 20261202000000 applied on top of the
// walking engine (0047) so walking-reset independence can be checked against the real engine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql, migrationSql } = require('./helpers/imap-walking-env.cjs');
const { CLOCK } = require('../imap/imap.js');

const CLOCK_SQL = fs.readFileSync(path.join(__dirname, '..', 'supabase/migrations/20261202000000_imap_world_clock.sql'), 'utf8');
const HOUR = 3600e3, DAY = 4 * HOUR, EPOCH = Date.UTC(2026, 0, 1);
const iso = (ms) => new Date(ms).toISOString();

test('iMap world clock (database)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(migrationSql());
  const walkSrc = async () => (await db.query(`SELECT string_agg(md5(prosrc), ',' ORDER BY proname) AS h FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'imap_walk%' OR proname = 'imap_take_step'`)).rows[0].h;
  const walkBefore = await walkSrc();
  await db.exec(CLOCK_SQL);

  const as = async (role, user, sql, params = []) => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user || '']);
    await db.exec(`SET ROLE ${role}`);
    try { return await db.query(sql, params); } finally { await db.exec('RESET ROLE'); }
  };
  const gt = async (ms) => (await db.query('SELECT * FROM public.imap_game_time($1::timestamptz)', [iso(ms)])).rows[0];

  await t.test('one game day lasts four real hours; six game days per real day; 1 real minute = 6 game minutes', async () => {
    assert.equal(Number((await gt(EPOCH)).cycle), 0);
    assert.equal((await gt(EPOCH)).game_minute, 0);
    assert.equal(Number((await gt(EPOCH + DAY - 1)).cycle), 0);
    assert.equal((await gt(EPOCH + DAY - 1)).game_minute, 1439);
    assert.equal(Number((await gt(EPOCH + DAY)).cycle), 1);
    assert.equal(Number((await gt(EPOCH + 24 * HOUR)).cycle), 6);                  // six per real day
    assert.equal((await gt(EPOCH + 60e3)).game_minute, 6);                          // one real minute
    assert.equal((await gt(EPOCH + 10e3)).game_minute, 1);                          // ten real seconds
    assert.equal((await gt(EPOCH + HOUR)).hour, 6);
  });

  await t.test('midnight rollover and times before the epoch', async () => {
    const a = await gt(EPOCH + 5 * DAY - 1), b = await gt(EPOCH + 5 * DAY);
    assert.equal(a.hour, 23); assert.equal(a.minute, 59); assert.equal(b.hour, 0); assert.equal(b.minute, 0);
    assert.equal(Number(b.cycle) - Number(a.cycle), 1);
    const before = await gt(EPOCH - 1);
    assert.equal(Number(before.cycle), -1); assert.equal(before.game_minute, 1439);
  });

  await t.test('daylight, sunrise, sunset and night boundaries', async () => {
    const atMin = (m) => gt(EPOCH + 7 * DAY + Math.ceil(m * 10e3));                  // 1 game minute = 10 s
    const cases = [[329, 'night', false], [330, 'sunrise', false], [359, 'sunrise', false], [360, 'sunrise', true],
      [389, 'sunrise', true], [390, 'day', true], [1049, 'day', true], [1050, 'sunset', true], [1079, 'sunset', true],
      [1080, 'sunset', false], [1109, 'sunset', false], [1110, 'night', false], [0, 'night', false]];
    for (const [m, phase, day] of cases) {
      const r = await atMin(m);
      assert.equal(r.game_minute, m); assert.equal(r.phase, phase, `minute ${m}`); assert.equal(r.is_daylight, day, `minute ${m}`);
    }
  });

  await t.test('server and renderer agree (5,000 timestamps) and phases match renderer darkness', async () => {
    let x = 12345;
    const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const times = Array.from({ length: 5000 }, () => EPOCH + Math.floor((rnd() - 0.2) * 400 * DAY));
    const rows = (await db.query(`SELECT t, g.* FROM unnest($1::timestamptz[]) WITH ORDINALITY AS u(t, i),
      LATERAL public.imap_game_time(u.t) g ORDER BY i`, [times.map(iso)])).rows;
    rows.forEach((r, i) => {
      const c = CLOCK.gameTime(times[i]);
      assert.equal(r.hour, c.hour); assert.equal(r.minute, c.minute); assert.equal(r.is_daylight, c.isDaylight);
      const d = CLOCK.darkness(r.game_minute);
      if (r.phase === 'day') assert.equal(d, 0);
      if (r.phase === 'night') assert.equal(d, 1);
      if (r.phase === 'sunrise' || r.phase === 'sunset') assert.ok(d >= 0 && d <= 1);
    });
    const cfg = (await db.query('SELECT * FROM public.imap_world_clock_settings')).rows[0];
    assert.equal(cfg.real_ms_per_game_day, CLOCK.REAL_MS_PER_GAME_DAY);
    assert.equal(new Date(cfg.epoch_utc).getTime(), CLOCK.EPOCH_UTC_MS);
    assert.equal(cfg.daylight_start_min, CLOCK.DAYLIGHT_START * 60);
    assert.equal(cfg.daylight_end_min, CLOCK.DAYLIGHT_END * 60);
  });

  await t.test('result is independent of the database session time zone', async () => {
    const ms = EPOCH + 123 * DAY + 4321e3;
    const ref = await gt(ms);
    for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Chatham', 'Asia/Kolkata']) {
      await db.exec(`SET TIME ZONE '${tz}'`);
      assert.deepEqual(await gt(ms), ref, tz);
    }
    await db.exec(`SET TIME ZONE 'UTC'`);
  });

  await t.test('RPC: authenticated only, no writes, current server time and locked config', async () => {
    await assert.rejects(as('anon', null, 'SELECT public.imap_get_world_clock()'), (e) => e.code === '42501');
    await assert.rejects(as('authenticated', null, 'SELECT public.imap_get_world_clock()'), (e) => e.code === '28000');
    await assert.rejects(as('authenticated', IDS.UA, 'SELECT * FROM public.imap_game_time(now())'), (e) => e.code === '42501');
    await assert.rejects(as('authenticated', IDS.UA, 'SELECT * FROM public.imap_world_clock_settings'), (e) => e.code === '42501');
    await assert.rejects(as('anon', null, 'SELECT * FROM public.imap_world_clock_settings'), (e) => e.code === '42501');
    const tup = async () => (await db.query(`SELECT coalesce(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint AS n FROM pg_stat_user_tables`)).rows[0].n;
    const before = Date.now();
    const v = (await as('authenticated', IDS.UA, 'SELECT public.imap_get_world_clock() AS v')).rows[0].v;
    const after = Date.now();
    assert.ok(v.server_now_ms >= before - 1000 && v.server_now_ms <= after + 1000);
    assert.equal(v.epoch_utc_ms, CLOCK.EPOCH_UTC_MS);
    assert.equal(v.real_ms_per_game_day, CLOCK.REAL_MS_PER_GAME_DAY);
    assert.equal(v.config_version, 1);
    assert.equal(v.game_minute, CLOCK.gameTime(v.server_now_ms).hour * 60 + CLOCK.gameTime(v.server_now_ms).minute);
    assert.ok(!('cycle' in v), 'no game-day number exposed (owner decision D2)');
    void tup; // pg_stat counters are not reliable inside PGlite; the definition check below covers writes
    const defs = (await db.query(`SELECT proname, prosrc, prosecdef, provolatile, proconfig FROM pg_proc
      WHERE proname IN ('imap_game_time', 'imap_get_world_clock')`)).rows;
    for (const d of defs) {
      assert.ok(!/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i.test(d.prosrc), `${d.proname} must not write`);
      assert.deepEqual(d.proconfig, ['search_path=""']);
    }
    assert.equal(defs.find((d) => d.proname === 'imap_game_time').prosecdef, false);
    await assert.rejects(db.query('UPDATE public.imap_world_clock_settings SET daylight_start_min = 300'), /imap_world_clock_settings_approved/);
    await assert.rejects(db.query('INSERT INTO public.imap_world_clock_settings (singleton) VALUES (false)'), /check/i);
  });

  await t.test('walking reset stays on midnight UTC, independent of the game clock', async () => {
    assert.equal(await walkSrc(), walkBefore, 'walking engine functions unchanged');
    const today = (await db.query('SELECT public.imap_walk_today()::text AS d')).rows[0].d;
    assert.equal(today, new Date().toISOString().slice(0, 10));
    // Game days roll over every 4 h while the UTC date does not; the UTC date rolls over at 00:00
    // regardless of the game hour. Both counters are pure functions of different boundaries.
    const utcDate = async (ms) => (await db.query(`SELECT ($1::timestamptz AT TIME ZONE 'UTC')::date::text AS d`, [iso(ms)])).rows[0].d;
    const base = Date.UTC(2026, 11, 2);
    assert.equal(await utcDate(base + 4 * HOUR - 1), await utcDate(base + 4 * HOUR));
    assert.notEqual(Number((await gt(base + 4 * HOUR - 1)).cycle), Number((await gt(base + 4 * HOUR)).cycle));
    assert.notEqual(await utcDate(base - 1), await utcDate(base));
    const src = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname IN ('imap_game_time','imap_get_world_clock')`)).rows.map((r) => r.prosrc).join();
    assert.ok(!/imap_walk/.test(src), 'clock never reads or writes walking tables');
  });
});
