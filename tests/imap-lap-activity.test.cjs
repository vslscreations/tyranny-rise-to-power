// iMap lap activity feed — migration 20261130000048 on top of 0047 and the real activity journal (0043).
const test = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const { IDS, environmentSql, worldActivitySql, migrationSql, lapActivitySql } = require('./helpers/imap-walking-env.cjs');

const { A, UA } = IDS;
let seq = 0;
const rid = () => `30000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

test('0048 fails cleanly without the activity journal', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(environmentSql());
    await db.exec(migrationSql());
    await assert.rejects(db.exec(lapActivitySql()), /capture_world_activity/);
    await db.exec('ROLLBACK').catch(() => {});
    assert.equal((await db.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.imap_lap_completions'::regclass AND NOT tgisinternal")).rows[0].n, 0);
  } finally { await db.close(); }
});

test('lap activity feed (0048)', async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(environmentSql());
  await db.exec(worldActivitySql());
  await db.exec(migrationSql());
  await db.exec(lapActivitySql());
  const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
  const step = async () => {
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [UA]);
    await db.exec('SET ROLE authenticated');
    try {
      const s = (await db.query('SELECT public.imap_get_walk_state() AS v')).rows[0].v;
      return (await db.query('SELECT public.imap_take_step($1, $2, $3::date) AS v', [rid(), s.version, s.walk_day])).rows[0].v;
    } finally { await db.exec('RESET ROLE'); }
  };

  await t.test('exactly one trigger; applying 0048 twice is refused (no duplicate records)', async () => {
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.imap_lap_completions'::regclass AND NOT tgisinternal")).n, 1);
    await assert.rejects(db.exec(lapActivitySql()), /already exists/);
    await db.exec('ROLLBACK').catch(() => {});
    assert.equal((await one("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'public.imap_lap_completions'::regclass AND NOT tgisinternal")).n, 1);
  });

  await t.test('80 steps → exactly 2 lap records in the feed, no steps, no money or XP', async () => {
    for (let i = 0; i < 80; i++) assert.equal((await step()).result, 'moved');
    const feed = (await db.query("SELECT action, entity_type, summary, actor_id, subject_id, details->'after'->>'lap_number' AS lap FROM public.world_activity WHERE category = 'imap' ORDER BY id")).rows;
    assert.deepEqual(feed.map((f) => [f.action, f.entity_type, f.summary, f.actor_id, f.subject_id, f.lap]), [
      ['created', 'imap_lap_completions', 'iMap lap created', A, A, '1'],
      ['created', 'imap_lap_completions', 'iMap lap created', A, A, '2'],
    ]);
    assert.equal((await one("SELECT count(*)::int AS n FROM public.world_activity WHERE category <> 'imap'")).n, 0, 'no balance/XP/other journal entries');
    assert.equal(Number((await one('SELECT balance FROM public.citizen_private WHERE citizen_id = $1', [A])).balance), 42);
  });

  await t.test('step-history cleanup adds nothing to the feed', async () => {
    const before = (await one('SELECT count(*)::int AS n FROM public.world_activity')).n;
    await db.exec("UPDATE public.imap_walk_steps SET created_at = now() - interval '31 days'");
    await db.exec((await one("SELECT command FROM cron.jobs WHERE name = 'imap-walk-steps-cleanup'")).command);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_walk_steps')).n, 0);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.imap_lap_completions')).n, 2);
    assert.equal((await one('SELECT count(*)::int AS n FROM public.world_activity')).n, before);
  });
});
