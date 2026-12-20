-- Correct one existing timed repetition goal and its matching legacy wording together.
-- Existing owner policies, review events, pause checks and canonical writers remain in force.
BEGIN;

CREATE FUNCTION public.correct_linked_coaching_goal(
  p_request_id uuid, p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' SET lock_timeout = '1s' AS $$
DECLARE
  actor uuid := auth.uid();
  keys text[] := ARRAY['training_intent','primary_goal','training_constraints'];
  k text;
  intent_key text := 'mcp-coaching-requirement:' || p_request_id::text;
  primary_key text;
  as_of timestamptz := statement_timestamp();
  replay boolean;
  actual jsonb;
  intent jsonb;
  legacy jsonb;
  outcome jsonb;
  idx text;
  opening text;
  clause constant text := '20+ trap-bar reps at 405 lb';
  new_opening constant text := 'APEX Austin on March 20, 2027';
  new_clause constant text := '30+ high-handle trap-bar deadlift reps at 405 lb in 60 seconds';
  wording text;
  constraints_before jsonb;
  receipt jsonb;
  saved public.coach_memories%ROWTYPE;
  companion public.coach_memories%ROWTYPE;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
    OR octet_length(p_expected::text) > 500
    OR NOT (p_expected @> '{"training_intent":{"version":3,"status":"confirmed"},
      "primary_goal":{"version":6,"status":"confirmed"},"training_constraints":{"version":21,"status":"confirmed"}}') THEN
    RAISE EXCEPTION 'Invalid linked goal revisions' USING ERRCODE = '22023';
  END IF;

  -- Share the request and category locks with the ordinary single-declaration writers.
  FOREACH k IN ARRAY array_prepend(intent_key, keys) LOOP
    IF NOT pg_try_advisory_xact_lock(hashtextextended(actor::text || ':' || k, 0)) THEN
      RAISE EXCEPTION 'Coaching profile busy' USING ERRCODE = '55P03';
    END IF;
  END LOOP;

  -- Both canonical keys must already exist for replay. A prior standalone save cannot
  -- become a pair. The companion key binds the fixed correction to all revisions.
  primary_key := 'linked-goal:' || p_request_id::text || ':' ||
    encode(sha256(convert_to(jsonb_build_array('apex-pull-v1',p_expected)::text, 'UTF8')), 'hex');
  replay := EXISTS (SELECT 1 FROM public.coach_memories WHERE user_id=actor AND idempotency_key=intent_key);
  IF replay IS DISTINCT FROM EXISTS (
    SELECT 1 FROM public.coach_memories WHERE user_id=actor AND idempotency_key=primary_key
  ) THEN
    RAISE EXCEPTION 'Correction request differs' USING ERRCODE = '22023';
  END IF;
  IF NOT replay THEN
    SELECT jsonb_object_agg(memory_key, jsonb_build_object('id',id,'version',version,'status',status))
      INTO actual FROM (
        SELECT DISTINCT ON (memory_key) * FROM public.coach_memories
        WHERE user_id=actor AND memory_key=ANY(keys) ORDER BY memory_key, version DESC
      ) latest WHERE status='confirmed' AND confirmed_at <= as_of
        AND (effective_from IS NULL OR effective_from <= as_of)
        AND (effective_until IS NULL OR effective_until > as_of)
        AND (review_after IS NULL OR review_after > as_of OR
          (last_reviewed_at IS NOT NULL AND last_reviewed_at BETWEEN review_after AND as_of));
    IF actual IS DISTINCT FROM p_expected OR NOT p_expected ?& keys THEN
      RAISE EXCEPTION 'Review the current coaching profile' USING ERRCODE = '40001';
    END IF;
  END IF;

  SELECT content INTO intent FROM public.coach_memories WHERE user_id=actor
    AND memory_key='training_intent' AND id=(p_expected#>>'{training_intent,id}')::uuid;
  SELECT content INTO legacy FROM public.coach_memories WHERE user_id=actor
    AND memory_key='primary_goal' AND kind='goal' AND id=(p_expected#>>'{primary_goal,id}')::uuid;
  SELECT to_jsonb(m) INTO constraints_before FROM public.coach_memories m WHERE user_id=actor
    AND memory_key='training_constraints' AND id=(p_expected#>>'{training_constraints,id}')::uuid;
  wording := legacy->>'goal';
  SELECT o,(n-1)::text INTO outcome,idx FROM jsonb_array_elements(intent->'outcomes') WITH ORDINALITY x(o,n)
    WHERE o#>>'{goal,id}'='goal:apex-pull';

  -- The caller supplies no replacement text. Keep the remainder of both declarations intact.
  opening := split_part(intent#>>'{event,name}',' — ',1);
  IF outcome IS NULL OR NOT coalesce(intent @> '{"event":{"date":null,"goalIds":["goal:apex-pull"]}}',false)
    OR NOT (outcome @> '{"goal":{"status":"active","targetDate":null,"target":{"role":"target",
      "comparison":"at_least","metric":{"metricId":"strength.repetitions","unit":"repetitions","value":30}}},
      "measurement":{"assessmentDefinition":{"id":"strength.repetition_capacity","version":"1.0.0"},
        "protocol":{"id":"strength-repetition-capacity-standard","version":"1.0.0"}},
      "baseline":{"status":"unknown"},"capability":{"status":"unsupported",
        "reason":"Competition trap-bar handle setup is unconfirmed."}}')
    OR outcome->'binding' IS DISTINCT FROM '{"movementId":"barbell_deadlift","variation":"APEX trap-bar deadlift",
      "distance":null,"equipmentIds":[],"assessmentContext":{"duration":{"unit":"s","value":120},
      "externalLoad":{"unit":"lb","value":405},"repetitions":null,"techniqueModifiers":[],"environmentModifiers":[]}}'::jsonb
    OR NOT (outcome#>>'{goal,statement}' ~* ALL (ARRAY['\mAPEX\M','\m405\M','\mApril 2027\M','\m2 minutes\M']))
    OR outcome#>>'{goal,statement}' ~* '(straight.bar|500)'
    OR jsonb_typeof(constraints_before#>'{content,constraints}') IS DISTINCT FROM 'string'
    OR constraints_before#>>'{content,constraints}' !~ '\mAPEX Austin\M'
    OR opening IS NULL OR opening !~ '^APEX near my [1-9][0-9](st|nd|rd|th) birthday in April 2027$'
    OR NOT starts_with(intent#>>'{event,name}',opening || ' — ')
    OR wording IS NULL OR NOT starts_with(wording,'Prepare for ' || opening || ' and ')
    OR strpos(wording,', ' || clause || ',') < strpos(wording,opening)+length(opening)
    OR strpos(substr(wording,strpos(wording,opening)+1),opening)>0
    OR strpos(substr(wording,strpos(wording,clause)+1),clause)>0 THEN
    RAISE EXCEPTION 'Correction does not match the existing goal' USING ERRCODE = '22023';
  END IF;

  wording := replace(replace(wording,clause,new_clause),opening,new_opening);
  legacy := jsonb_set(legacy,'{goal}',to_jsonb(wording));
  intent := jsonb_set(intent,'{event,name}',to_jsonb(new_opening || substr(intent#>>'{event,name}',length(opening)+1)));
  intent := jsonb_set(intent,'{event,date}','"2027-03-20"');
  outcome := jsonb_set(outcome,'{goal,statement}',to_jsonb('APEX Austin, March 20, 2027. Pull ' || new_clause ||
    '. Athlete-reported simulation baseline of 23 reps.'));
  outcome := jsonb_set(outcome,'{goal,targetDate}',intent#>'{event,date}');
  outcome := jsonb_set(outcome,'{binding,variation}','"high-handle trap-bar deadlift"');
  outcome := jsonb_set(outcome,'{binding,assessmentContext,duration,value}','60');
  outcome := jsonb_set(outcome,'{capability,reason}','"No automated high-handle trap-bar assessment established."');
  intent := jsonb_set(intent,ARRAY['outcomes',idx],outcome);
  receipt := public.save_mcp_coaching_requirement(p_request_id,'training_intent',p_expected->'training_intent',intent);
  PERFORM public.correct_coach_memory_with_review((p_expected#>>'{primary_goal,id}')::uuid,legacy,primary_key);

  SELECT * INTO saved FROM public.coach_memories WHERE user_id=actor AND memory_key='training_intent'
    AND idempotency_key=intent_key AND id=(receipt->>'id')::uuid;
  SELECT * INTO companion FROM public.coach_memories WHERE user_id=actor AND memory_key='primary_goal'
    AND idempotency_key=primary_key;
  -- The canonical writer stamps all source times with the new confirmation time.
  intent := jsonb_set(intent,'{confirmedAt}',saved.content->'confirmedAt');
  intent := jsonb_set(intent,'{outcomes}',(SELECT jsonb_agg(jsonb_set(o,'{goal,source,confirmedAt}',intent->'confirmedAt') ORDER BY n)
    FROM jsonb_array_elements(intent->'outcomes') WITH ORDINALITY x(o,n)));
  IF saved.id IS NULL OR companion.id IS NULL
    OR saved.content IS DISTINCT FROM intent OR companion.content IS DISTINCT FROM legacy
    OR saved.supersedes_id IS DISTINCT FROM (p_expected#>>'{training_intent,id}')::uuid
    OR companion.supersedes_id IS DISTINCT FROM (p_expected#>>'{primary_goal,id}')::uuid
    OR saved.version <> (p_expected#>>'{training_intent,version}')::int+1
    OR companion.version <> (p_expected#>>'{primary_goal,version}')::int+1
    OR (NOT replay AND (saved.status <> 'confirmed' OR companion.status <> 'confirmed')) THEN
    RAISE EXCEPTION 'Could not verify the goal pair' USING ERRCODE = '55000';
  END IF;
  -- zz_advance_coach_context_revision serializes every owner memory change from the first
  -- save through commit, including review/withdrawal, which takes a different advisory lock.
  -- Read again under that fence without reversing the normal source to revision lock order.
  IF NOT replay AND (
    NOT EXISTS (SELECT 1 FROM public.coach_memories m WHERE user_id=actor AND status='confirmed'
      AND memory_key='training_constraints' AND to_jsonb(m)=constraints_before)
    OR EXISTS (SELECT 1 FROM public.coach_memories WHERE user_id=actor AND
      ((memory_key='training_intent' AND version>4) OR (memory_key='primary_goal' AND version>7)
        OR (memory_key='training_constraints' AND version>21)))
  ) THEN
    RAISE EXCEPTION 'Coaching profile changed during correction' USING ERRCODE = '40001';
  END IF;
  RETURN jsonb_build_object('training_intent',receipt,'primary_goal',jsonb_build_object(
    'id',companion.id,'version',companion.version,'userId',actor,'key',companion.memory_key,
    'requestId',p_request_id,'content',companion.content,'provenance',companion.provenance,
    'confirmedAt',to_char(companion.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
END;
$$;
REVOKE ALL ON FUNCTION public.correct_linked_coaching_goal(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.correct_linked_coaching_goal(uuid,jsonb) TO authenticated;
COMMIT;
