-- Owner balance adjustment: preview, atomic execution, per-citizen ledger, and inspection.
-- Release-candidate migrations 00013–00015 are assigned to tutorial/Tips, conflict handling,
-- and presence privacy. This unapplied feature migration is sequenced at 00016.
BEGIN;

CREATE TABLE public.owner_bulk_balance_adjustments (
  reference uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_citizen_id uuid NOT NULL REFERENCES public.citizens(id),
  scope text NOT NULL CHECK (scope IN ('citizen','all')),
  target_citizen_id uuid REFERENCES public.citizens(id),
  mode text NOT NULL CHECK (mode IN ('add','deduct','set')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  include_owner boolean NOT NULL DEFAULT false,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 500),
  affected_count integer NOT NULL CHECK (affected_count >= 0),
  total_before numeric(20,2) NOT NULL,
  total_after numeric(20,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text NOT NULL,
  UNIQUE (owner_citizen_id, idempotency_key),
  CHECK ((scope = 'citizen' AND target_citizen_id IS NOT NULL) OR (scope = 'all' AND target_citizen_id IS NULL))
);
ALTER TABLE public.owner_bulk_balance_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_bulk_balance_adjustments FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE public.owner_bulk_balance_adjustment_items (
  reference uuid NOT NULL REFERENCES public.owner_bulk_balance_adjustments(reference) ON DELETE CASCADE,
  citizen_id uuid NOT NULL REFERENCES public.citizens(id),
  adjustment_id uuid NOT NULL REFERENCES public.owner_balance_adjustments(id),
  before_balance numeric(12,2) NOT NULL,
  after_balance numeric(12,2) NOT NULL,
  PRIMARY KEY (reference, citizen_id),
  UNIQUE (adjustment_id)
);
ALTER TABLE public.owner_bulk_balance_adjustment_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_bulk_balance_adjustment_items FROM PUBLIC, anon, authenticated, service_role;

-- A set operation that already equals the requested balance is still audited. Permit a zero
-- ledger delta only for entries carrying this migration's private marker.
ALTER TABLE public.owner_balance_adjustments DROP CONSTRAINT owner_balance_adjustments_amount_check;
ALTER TABLE public.owner_balance_adjustments ADD CONSTRAINT owner_balance_adjustments_amount_check
  CHECK (amount <> 0 OR idempotency_key LIKE 'owner-bulk-balance:%');

CREATE FUNCTION public.owner_bulk_balance_preview(
  p_scope text, p_target_citizen_id uuid, p_mode text, p_amount numeric, p_include_owner boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_owner uuid; v_count integer; v_before numeric; v_after numeric; v_insufficient integer;
BEGIN
  SELECT c.id INTO v_owner FROM citizens c WHERE c.auth_user_id=auth.uid();
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM moneytree_owners WHERE citizen_id=v_owner) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  IF p_scope IS NULL OR p_mode IS NULL OR p_scope NOT IN ('citizen','all') OR p_mode NOT IN ('add','deduct','set') OR p_amount IS NULL
     OR p_amount<=0 OR p_amount>9999999999.99 OR p_amount<>round(p_amount,2)
     OR (p_scope='citizen' AND p_target_citizen_id IS NULL) OR (p_scope='all' AND p_target_citizen_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Invalid adjustment values' USING ERRCODE='22023';
  END IF;
  SELECT count(*)::integer, coalesce(sum(cp.balance),0),
    count(*) FILTER (WHERE p_mode='deduct' AND cp.balance<p_amount)::integer
    INTO v_count,v_before,v_insufficient
    FROM citizen_private cp JOIN citizens c ON c.id=cp.citizen_id
   WHERE (p_scope='all' AND (p_include_owner OR cp.citizen_id<>v_owner))
      OR (p_scope='citizen' AND cp.citizen_id=p_target_citizen_id AND (p_include_owner OR cp.citizen_id<>v_owner));
  IF p_scope='citizen' AND v_count=0 THEN RAISE EXCEPTION 'Citizen balance record not found' USING ERRCODE='P0002'; END IF;
  v_after := CASE p_mode WHEN 'add' THEN v_before + v_count*p_amount
    WHEN 'deduct' THEN v_before - v_count*p_amount ELSE v_count*p_amount END;
  RETURN jsonb_build_object('scope',p_scope,'mode',p_mode,'amount',p_amount,'affected',v_count,
    'total_before',v_before,'total_after',v_after,'delta',v_after-v_before,
    'insufficient',v_insufficient,'includes_owner',p_include_owner);
END $$;

CREATE FUNCTION public.owner_bulk_balance_apply(
  p_scope text, p_target_citizen_id uuid, p_mode text, p_amount numeric, p_include_owner boolean,
  p_reason text, p_key text, p_expected_preview jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  v_owner uuid; v_preview jsonb; v_row record; v_after numeric(12,2); v_adjustment uuid;
  v_reference uuid:=gen_random_uuid(); v_existing public.owner_bulk_balance_adjustments%ROWTYPE;
  v_reason text:=btrim(coalesce(p_reason,'')); v_uid uuid:=auth.uid();
BEGIN
  SELECT c.id INTO v_owner FROM citizens c WHERE c.auth_user_id=v_uid;
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM moneytree_owners WHERE citizen_id=v_owner) THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501';
  END IF;
  IF p_key IS NULL OR char_length(p_key) NOT BETWEEN 8 AND 200 THEN RAISE EXCEPTION 'A request key is required' USING ERRCODE='22023'; END IF;
  -- Serialize retries of one logical request before the duplicate check.
  PERFORM pg_advisory_xact_lock(hashtext(v_owner::text),hashtext(p_key));
  SELECT * INTO v_existing FROM owner_bulk_balance_adjustments
   WHERE owner_citizen_id=v_owner AND idempotency_key=p_key;
  IF FOUND THEN
    IF v_existing.scope IS DISTINCT FROM p_scope OR v_existing.target_citizen_id IS DISTINCT FROM p_target_citizen_id
       OR v_existing.mode IS DISTINCT FROM p_mode OR v_existing.amount IS DISTINCT FROM p_amount
       OR v_existing.include_owner IS DISTINCT FROM p_include_owner OR v_existing.reason IS DISTINCT FROM v_reason THEN
      RAISE EXCEPTION 'Request key was already used for a different balance adjustment' USING ERRCODE='PT409';
    END IF;
    RETURN to_jsonb(v_existing);
  END IF;
  IF char_length(v_reason) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Enter a reason of 5–500 characters' USING ERRCODE='22023'; END IF;
  IF p_expected_preview IS NULL THEN RAISE EXCEPTION 'A reviewed impact preview is required' USING ERRCODE='22023'; END IF;

  -- Lock the complete target set in stable order before recalculating preview.
  PERFORM cp.citizen_id FROM citizen_private cp
   WHERE (p_scope='all' AND (p_include_owner OR cp.citizen_id<>v_owner))
      OR (p_scope='citizen' AND cp.citizen_id=p_target_citizen_id AND (p_include_owner OR cp.citizen_id<>v_owner))
   ORDER BY cp.citizen_id FOR UPDATE;
  v_preview:=owner_bulk_balance_preview(p_scope,p_target_citizen_id,p_mode,p_amount,p_include_owner);
  IF v_preview IS DISTINCT FROM p_expected_preview THEN
    RAISE EXCEPTION 'Balances changed after preview. Refresh the impact and confirm again.' USING ERRCODE='PT409';
  END IF;
  IF (v_preview->>'insufficient')::integer>0 THEN RAISE EXCEPTION 'Insufficient funds: no citizens were changed' USING ERRCODE='23514'; END IF;
  IF (v_preview->>'affected')::integer=0 THEN RAISE EXCEPTION 'No citizens are eligible for this adjustment' USING ERRCODE='22023'; END IF;
  IF (v_preview->>'total_after')::numeric < 0 THEN RAISE EXCEPTION 'Adjustment exceeds supported balance limits' USING ERRCODE='23514'; END IF;
  INSERT INTO owner_bulk_balance_adjustments(reference,owner_citizen_id,scope,target_citizen_id,mode,amount,
    include_owner,reason,affected_count,total_before,total_after,idempotency_key)
  VALUES(v_reference,v_owner,p_scope,p_target_citizen_id,p_mode,p_amount,p_include_owner,v_reason,
    (v_preview->>'affected')::integer,(v_preview->>'total_before')::numeric,(v_preview->>'total_after')::numeric,p_key);

  PERFORM set_config('app.owner_balance_adjustment','on',true);
  FOR v_row IN SELECT cp.citizen_id,cp.balance,c.auth_user_id FROM citizen_private cp
    JOIN citizens c ON c.id=cp.citizen_id
   WHERE (p_scope='all' AND (p_include_owner OR cp.citizen_id<>v_owner))
      OR (p_scope='citizen' AND cp.citizen_id=p_target_citizen_id AND (p_include_owner OR cp.citizen_id<>v_owner))
   ORDER BY cp.citizen_id FOR UPDATE OF cp LOOP
    v_after:=CASE p_mode WHEN 'add' THEN v_row.balance+p_amount WHEN 'deduct' THEN v_row.balance-p_amount ELSE p_amount END;
    IF v_after<0 OR v_after>9999999999.99 THEN RAISE EXCEPTION 'Balance boundary violation' USING ERRCODE='23514'; END IF;
    INSERT INTO owner_balance_adjustments(owner_citizen_id,target_citizen_id,amount,reason,idempotency_key,balance_before,balance_after)
    VALUES(v_owner,v_row.citizen_id,v_after-v_row.balance,v_reason,'owner-bulk-balance:'||p_key||':'||v_row.citizen_id::text,v_row.balance,v_after)
    RETURNING id INTO v_adjustment;
    UPDATE citizen_private SET balance=v_after WHERE citizen_id=v_row.citizen_id;
    INSERT INTO owner_bulk_balance_adjustment_items(reference,citizen_id,adjustment_id,before_balance,after_balance)
    VALUES(v_reference,v_row.citizen_id,v_adjustment,v_row.balance,v_after);
    IF v_row.auth_user_id IS NOT NULL AND to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
      PERFORM realtime.send(jsonb_build_object('source','owner_bulk_adjustment'), 'balance_changed',
        'citizen-balance:'||v_row.auth_user_id::text, true);
    END IF;
  END LOOP;
  PERFORM set_config('app.owner_balance_adjustment','off',true);
  RETURN (SELECT to_jsonb(b) FROM owner_bulk_balance_adjustments b WHERE reference=v_reference);
END $$;

CREATE FUNCTION public.owner_bulk_balance_history(p_limit integer DEFAULT 25,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_owner uuid;
BEGIN
  SELECT c.id INTO v_owner FROM citizens c WHERE c.auth_user_id=auth.uid();
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM moneytree_owners WHERE citizen_id=v_owner) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
    SELECT reference,scope,target_citizen_id,mode,amount,include_owner,reason,affected_count,total_before,total_after,created_at
      FROM owner_bulk_balance_adjustments WHERE owner_citizen_id=v_owner
      ORDER BY created_at DESC LIMIT least(greatest(coalesce(p_limit,25),1),100) OFFSET greatest(coalesce(p_offset,0),0)
  ) x),'[]'::jsonb);
END $$;

CREATE FUNCTION public.owner_bulk_balance_inspect(p_reference uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v_owner uuid; v_result jsonb;
BEGIN
  SELECT c.id INTO v_owner FROM citizens c WHERE c.auth_user_id=auth.uid();
  IF v_owner IS NULL OR NOT EXISTS (SELECT 1 FROM moneytree_owners WHERE citizen_id=v_owner) THEN RAISE EXCEPTION 'Owner access required' USING ERRCODE='42501'; END IF;
  SELECT to_jsonb(b) || jsonb_build_object('items',coalesce((SELECT jsonb_agg(
    jsonb_build_object('citizen_id',i.citizen_id,'public_name',c.public_name,'adjustment_id',i.adjustment_id,
      'before_balance',i.before_balance,'after_balance',i.after_balance) ORDER BY c.public_name,i.citizen_id)
    FROM owner_bulk_balance_adjustment_items i JOIN citizens c ON c.id=i.citizen_id WHERE i.reference=b.reference),'[]'::jsonb))
    INTO v_result FROM owner_bulk_balance_adjustments b WHERE b.reference=p_reference AND b.owner_citizen_id=v_owner;
  IF v_result IS NULL THEN RAISE EXCEPTION 'Adjustment not found' USING ERRCODE='P0002'; END IF;
  RETURN v_result;
END $$;

ALTER FUNCTION public.owner_bulk_balance_preview(text,uuid,text,numeric,boolean) OWNER TO postgres;
ALTER FUNCTION public.owner_bulk_balance_apply(text,uuid,text,numeric,boolean,text,text,jsonb) OWNER TO postgres;
ALTER FUNCTION public.owner_bulk_balance_history(integer,integer) OWNER TO postgres;
ALTER FUNCTION public.owner_bulk_balance_inspect(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.owner_bulk_balance_preview(text,uuid,text,numeric,boolean),
  public.owner_bulk_balance_apply(text,uuid,text,numeric,boolean,text,text,jsonb),
  public.owner_bulk_balance_history(integer,integer),public.owner_bulk_balance_inspect(uuid)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.owner_bulk_balance_preview(text,uuid,text,numeric,boolean),
  public.owner_bulk_balance_apply(text,uuid,text,numeric,boolean,text,text,jsonb),
  public.owner_bulk_balance_history(integer,integer),public.owner_bulk_balance_inspect(uuid) TO authenticated;
COMMIT;
