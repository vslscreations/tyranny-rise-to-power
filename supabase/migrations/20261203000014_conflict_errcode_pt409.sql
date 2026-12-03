-- Conflict errors ("changed by someone else", "price changed", "already reviewed") were raised with
-- SQLSTATE 40001 (serialization_failure). PostgREST treats 40001 as transient and retries the
-- transaction, so a stale save hung instead of returning the conflict to the client.
-- Re-raise them as PT409: PostgREST returns HTTP 409 with code "PT409" and does not retry.
-- Each affected public function is redefined in place (CREATE OR REPLACE keeps owner and grants).
DO $$
DECLARE r record; v_def text; n int := 0;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public' AND p.prokind = 'f' AND p.prosrc ~ $re$ERRCODE\s*=\s*'40001'$re$
  LOOP
    v_def := regexp_replace(pg_get_functiondef(r.oid), $re$(ERRCODE\s*=\s*)'40001'$re$, $rp$\1'PT409'$rp$, 'g');
    EXECUTE v_def;
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'conflict errcode: % function(s) switched to PT409', n;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
             WHERE ns.nspname = 'public' AND p.prosrc ~ $re$ERRCODE\s*=\s*'40001'$re$) THEN
    RAISE EXCEPTION 'conflict errcode rewrite incomplete';
  END IF;
END;
$$;
