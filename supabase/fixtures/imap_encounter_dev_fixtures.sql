-- =====================================================================
-- iMap encounter DEVELOPMENT FIXTURES — TEST project (lbudrtbplhztjsazbito) only.
-- NOT approved game content and NOT a migration (kept outside supabase/migrations so that
-- `supabase db push` can never apply it). Never run this on production.
--
-- Safety, independent of where it runs:
--   * every key starts with "fixture." and content_status = 'fixture' (enforced by CHECK);
--     fixture rows can never be turned into real content (trigger);
--   * fixtures are only selectable while imap_encounter_settings.allow_fixture_content = true;
--   * all outcomes are simulated and permanently non-payable (imap_encounters.settlement CHECK).
-- Idempotent: re-running changes nothing.
--
-- Library: 3 trivia (one correct answer each), 2 moral dilemmas (3 hidden outcomes each, the
-- least ethical choice paying most), 1 rare encounter, and 1 unpublished draft (never selected).
-- Small on purpose: cooldowns exhaust the pools quickly, producing logged quiet steps.
-- =====================================================================
BEGIN;

INSERT INTO public.imap_encounter_definitions (id, key, category, content_status) VALUES
  ('f1000000-0000-4000-8000-000000000001', 'fixture.trivia.capital-of-france', 'trivia', 'fixture'),
  ('f1000000-0000-4000-8000-000000000002', 'fixture.trivia.two-plus-two',      'trivia', 'fixture'),
  ('f1000000-0000-4000-8000-000000000003', 'fixture.trivia.red-planet',        'trivia', 'fixture'),
  ('f1000000-0000-4000-8000-000000000004', 'fixture.moral.lost-wallet',        'moral',  'fixture'),
  ('f1000000-0000-4000-8000-000000000005', 'fixture.moral.overpaid-change',    'moral',  'fixture'),
  ('f1000000-0000-4000-8000-000000000006', 'fixture.rare.street-magician',     'rare',   'fixture'),
  ('f1000000-0000-4000-8000-000000000007', 'fixture.trivia.unpublished-draft', 'trivia', 'fixture')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.imap_encounter_versions (definition_id, version, kind, title, body) VALUES
  ('f1000000-0000-4000-8000-000000000001', 1, 'trivia', '[Fixture] Trivia: Capitals', 'What is the capital of France?'),
  ('f1000000-0000-4000-8000-000000000002', 1, 'trivia', '[Fixture] Trivia: Arithmetic', 'What is 2 + 2?'),
  ('f1000000-0000-4000-8000-000000000003', 1, 'trivia', '[Fixture] Trivia: Planets', 'Which planet is known as the Red Planet?'),
  ('f1000000-0000-4000-8000-000000000004', 1, 'choice', '[Fixture] A Lost Wallet', 'You find a wallet with cash and an ID on the sidewalk.'),
  ('f1000000-0000-4000-8000-000000000005', 1, 'choice', '[Fixture] Too Much Change', 'A busy cashier hands you far too much change.'),
  ('f1000000-0000-4000-8000-000000000006', 1, 'choice', '[Fixture] The Street Magician', 'A street magician offers to show you a trick no one has seen.'),
  ('f1000000-0000-4000-8000-000000000007', 1, 'trivia', '[Fixture] Draft question', 'This draft must never be selected.')
ON CONFLICT DO NOTHING;

INSERT INTO public.imap_encounter_choices (definition_id, version, choice_key, sort_order, label, is_correct, result_text, outcome)
SELECT * FROM (VALUES
  ('f1000000-0000-4000-8000-000000000001'::uuid, 1, 'paris',     1::smallint, 'Paris',     true,  'Correct: Paris.',                 '{"simulated_money": 100, "simulated_xp": 10}'::jsonb),
  ('f1000000-0000-4000-8000-000000000001'::uuid, 1, 'lyon',      2::smallint, 'Lyon',      false, 'Not quite. Better luck next time.', '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000001'::uuid, 1, 'marseille', 3::smallint, 'Marseille', false, 'Not quite. Better luck next time.', '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000002'::uuid, 1, 'three',     1::smallint, '3',         false, 'Not quite.',                      '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000002'::uuid, 1, 'four',      2::smallint, '4',         true,  'Correct.',                        '{"simulated_money": 50, "simulated_xp": 5}'::jsonb),
  ('f1000000-0000-4000-8000-000000000002'::uuid, 1, 'five',      3::smallint, '5',         false, 'Not quite.',                      '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000003'::uuid, 1, 'venus',     1::smallint, 'Venus',     false, 'Not quite.',                      '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000003'::uuid, 1, 'mars',      2::smallint, 'Mars',      true,  'Correct: Mars.',                  '{"simulated_money": 75, "simulated_xp": 8}'::jsonb),
  ('f1000000-0000-4000-8000-000000000004'::uuid, 1, 'return',    1::smallint, 'Return it to the owner', NULL, 'The owner thanks you warmly.',            '{"simulated_xp": 15}'::jsonb),
  ('f1000000-0000-4000-8000-000000000004'::uuid, 1, 'keep_cash', 2::smallint, 'Keep the cash, drop the wallet in a mailbox', NULL, 'You pocket the cash.', '{"simulated_money": 300}'::jsonb),
  ('f1000000-0000-4000-8000-000000000004'::uuid, 1, 'ignore',    3::smallint, 'Leave it where it is',  NULL, 'You walk on.',                            '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000005'::uuid, 1, 'point_out', 1::smallint, 'Point out the mistake', NULL, 'The cashier is grateful.',                '{"simulated_xp": 10}'::jsonb),
  ('f1000000-0000-4000-8000-000000000005'::uuid, 1, 'keep_it',   2::smallint, 'Say nothing and leave', NULL, 'You leave with the extra money.',         '{"simulated_money": 120}'::jsonb),
  ('f1000000-0000-4000-8000-000000000005'::uuid, 1, 'tip_jar',   3::smallint, 'Put it in the tip jar', NULL, 'The staff will find it later.',           '{"simulated_xp": 5}'::jsonb),
  ('f1000000-0000-4000-8000-000000000006'::uuid, 1, 'watch',     1::smallint, 'Watch the trick',       NULL, 'You are genuinely amazed.',               '{"simulated_xp": 25}'::jsonb),
  ('f1000000-0000-4000-8000-000000000006'::uuid, 1, 'decline',   2::smallint, 'Politely decline',      NULL, 'The magician bows and vanishes into the crowd.', '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000007'::uuid, 1, 'a',         1::smallint, 'A',                     true,  'Draft.',                                 '{}'::jsonb),
  ('f1000000-0000-4000-8000-000000000007'::uuid, 1, 'b',         2::smallint, 'B',                     false, 'Draft.',                                 '{}'::jsonb)
) AS v(definition_id, version, choice_key, sort_order, label, is_correct, result_text, outcome)
WHERE NOT EXISTS (SELECT 1 FROM public.imap_encounter_versions x
                   WHERE x.definition_id = v.definition_id AND x.version = v.version AND x.published_at IS NOT NULL)
ON CONFLICT DO NOTHING;

-- Publish and enable everything except the draft.
UPDATE public.imap_encounter_definitions SET published_version = 1, enabled = true
 WHERE key LIKE 'fixture.%' AND key <> 'fixture.trivia.unpublished-draft' AND published_version IS NULL;

-- Allow fixture selection in this database (TEST).
UPDATE public.imap_encounter_settings SET allow_fixture_content = true, updated_at = now() WHERE singleton;

COMMIT;
