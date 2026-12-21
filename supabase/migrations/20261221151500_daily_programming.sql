BEGIN;

-- The check-in is a replaceable projection. Its row lock serializes presentation
-- and acceptance. Neither a check-in reset nor a later read mutates the journal.
CREATE TABLE public.daily_prescriptions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  revision uuid NOT NULL,
  sequence_no bigint GENERATED ALWAYS AS IDENTITY,
  existing_at_upgrade boolean NOT NULL DEFAULT false,
  presented_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  check_in_revision uuid NOT NULL,
  prescription jsonb NOT NULL CHECK (jsonb_typeof(prescription) = 'object'),
  feedback text CHECK (length(feedback) BETWEEN 1 AND 400),
  PRIMARY KEY (user_id, local_date, revision),
  UNIQUE (user_id, revision)
);

CREATE TABLE public.daily_acceptances (
  user_id uuid NOT NULL,
  local_date date NOT NULL,
  revision uuid NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, local_date),
  UNIQUE (user_id, local_date, revision),
  FOREIGN KEY (user_id, local_date, revision)
    REFERENCES public.daily_prescriptions(user_id, local_date, revision) ON DELETE CASCADE
);

CREATE TABLE public.daily_completions (
  user_id uuid NOT NULL,
  local_date date NOT NULL,
  revision uuid NOT NULL,
  workout_id uuid NOT NULL UNIQUE,
  mapping jsonb NOT NULL,
  linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, local_date),
  FOREIGN KEY (user_id, local_date, revision)
    REFERENCES public.daily_acceptances(user_id, local_date, revision) ON DELETE CASCADE,
  FOREIGN KEY (workout_id, user_id) REFERENCES public.workouts(id, user_id) ON DELETE CASCADE
);

ALTER TABLE public.daily_prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_prescriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.daily_acceptances FORCE ROW LEVEL SECURITY;
ALTER TABLE public.daily_completions FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_prescriptions, public.daily_acceptances, public.daily_completions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.daily_prescriptions, public.daily_acceptances, public.daily_completions TO authenticated;
CREATE POLICY read_own ON public.daily_prescriptions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY read_own ON public.daily_acceptances FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY read_own ON public.daily_completions FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- An existing dated draft may be edited or explicitly accepted after upgrade.
-- Preserve only the version actually available, never invent earlier versions.
CREATE FUNCTION public.retain_existing_daily_draft(c public.coach_daily_checkins)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
  INSERT INTO public.daily_prescriptions(user_id,local_date,revision,check_in_revision,prescription,feedback,existing_at_upgrade)
    SELECT c.user_id,c.local_date,(c.session_draft->>'revision')::uuid,c.check_in_revision,c.session_draft->'draft',
      CASE WHEN c.session_draft->'editFeedback'->-1->>'draftRevision' = c.session_draft->>'revision'
        THEN c.session_draft->'editFeedback'->-1->>'text' END,true
    WHERE c.session_draft->>'revision' IS NOT NULL
    ON CONFLICT (user_id,local_date,revision) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION public.retain_existing_daily_draft(public.coach_daily_checkins) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.journal_daily_prescription() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  draft jsonb := NEW.session_draft;
  edit jsonb := draft->'editFeedback'->-1;
BEGIN
  IF EXISTS (SELECT FROM public.daily_acceptances WHERE user_id = NEW.user_id AND local_date = NEW.local_date) THEN
    RAISE EXCEPTION 'Daily prescription already accepted' USING ERRCODE = '40001';
  END IF;
  PERFORM public.retain_existing_daily_draft(OLD);
  INSERT INTO public.daily_prescriptions(user_id, local_date, revision, check_in_revision, prescription, feedback)
    VALUES (NEW.user_id, NEW.local_date, (draft->>'revision')::uuid, NEW.check_in_revision, draft->'draft',
      CASE WHEN edit->>'draftRevision' = draft->>'revision' THEN edit->>'text' END);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.journal_daily_prescription() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER journal_daily_prescription AFTER UPDATE OF session_draft ON public.coach_daily_checkins
  FOR EACH ROW WHEN (NEW.session_draft IS NOT NULL AND NEW.session_draft IS DISTINCT FROM OLD.session_draft)
  EXECUTE FUNCTION public.journal_daily_prescription();

-- Only the verified Today server may accept, after rechecking safety and local date.
CREATE FUNCTION public.accept_daily_prescription(p_owner uuid, p_date date, p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  accepted public.daily_acceptances;
  current_day public.coach_daily_checkins;
BEGIN
  SELECT c.* INTO current_day FROM public.coach_daily_checkins c
    WHERE c.user_id = p_owner AND c.local_date = p_date AND c.session_draft->>'revision' = p_revision::text
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stale prescription' USING ERRCODE = '40001'; END IF;
  PERFORM public.retain_existing_daily_draft(current_day);
  INSERT INTO public.daily_acceptances(user_id, local_date, revision)
    VALUES (p_owner, p_date, p_revision) ON CONFLICT (user_id, local_date) DO NOTHING;
  SELECT * INTO STRICT accepted FROM public.daily_acceptances
    WHERE user_id = p_owner AND local_date = p_date AND revision = p_revision;
  RETURN to_jsonb(accepted);
END;
$$;
REVOKE ALL ON FUNCTION public.accept_daily_prescription(uuid,date,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.accept_daily_prescription(uuid,date,uuid) TO service_role;

-- The mapping is frozen with the original request. Even recovery through the
-- generic capture RPC must commit the link or roll back the entire workout.
CREATE FUNCTION public.link_daily_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  link jsonb := NEW.payload#>'{response,todaySession}';
  plan jsonb;
  day date;
  events integer;
  slots integer;
  idx jsonb;
BEGIN
  SELECT p.local_date, p.prescription INTO day, plan
    FROM public.daily_acceptances a JOIN public.daily_prescriptions p USING (user_id, local_date, revision)
    WHERE a.user_id = auth.uid() AND a.revision = (link->>'revision')::uuid;
  IF NOT FOUND OR NEW.user_id IS DISTINCT FROM auth.uid() OR NEW.kind <> 'workout'
     OR NEW.payload#>'{response,correction}' IS NOT NULL OR plan->>'dayType' = 'rest'
     OR NEW.workout_id IS NULL OR NEW.canonical_revision IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'No matching accepted session' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT FROM (VALUES (NEW.payload#>'{provenance,occurrence}'), (NEW.payload#>'{provenance,fields,blocks}'),
      (NEW.payload#>'{provenance,fields,quantities}')) AS sources(field)
    WHERE (field->>'origin' = 'athlete_reported' AND field->>'reviewState' IN ('athlete_confirmed','corrected')) IS NOT TRUE
  ) THEN RAISE EXCEPTION 'Daily work requires confirmed actuals' USING ERRCODE = '22023'; END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(link->'events') e WHERE jsonb_typeof(e) <> 'object'
      OR NOT (e ? 'plannedIndex') OR (e - 'plannedIndex' - 'restSeconds') <> '{}'::jsonb
      OR (e ? 'restSeconds' AND (jsonb_typeof(e->'restSeconds') <> 'number' OR (e->>'restSeconds')::numeric NOT BETWEEN 0 AND 86400))
  ) OR EXISTS (
    SELECT FROM jsonb_array_elements(link->'skipped') s GROUP BY s HAVING count(*) > 1
  ) OR EXISTS (
    SELECT FROM jsonb_array_elements(link->'events') e WHERE e->'plannedIndex' <> 'null'::jsonb
      GROUP BY e->'plannedIndex' HAVING count(*) > 1
  ) THEN RAISE EXCEPTION 'Combine repeated sets in one event' USING ERRCODE = '22023'; END IF;
  SELECT count(*) INTO events FROM public.workouts w,
    jsonb_array_elements(w.blocks) b, jsonb_array_elements(b->'segments') s, jsonb_array_elements(s->'events') e
    WHERE w.user_id = NEW.user_id AND w.id = NEW.workout_id AND w.workout_date = day;
  slots := jsonb_array_length(plan->'warmUp') + jsonb_array_length(plan->'mainWork')
         + jsonb_array_length(plan->'supportingWork') + jsonb_array_length(plan->'cooldown');
  IF (events BETWEEN 1 AND 100 AND jsonb_typeof(link->'events') = 'array'
      AND jsonb_array_length(link->'events') = events AND jsonb_typeof(link->'skipped') = 'array'
      AND jsonb_array_length(link->'skipped') <= slots AND pg_column_size(link) <= 32000) IS NOT TRUE THEN
    RAISE EXCEPTION 'Invalid daily work mapping' USING ERRCODE = '22023';
  END IF;
  FOR idx IN SELECT value FROM jsonb_array_elements(link->'skipped')
    UNION ALL SELECT value->'plannedIndex' FROM jsonb_array_elements(link->'events') WHERE value->'plannedIndex' IS DISTINCT FROM 'null'::jsonb
  LOOP
    IF (jsonb_typeof(idx) = 'number' AND idx::text ~ '^[0-9]+$' AND idx::integer < slots) IS NOT TRUE
       OR (link->'skipped' @> jsonb_build_array(idx) AND link->'events' @> jsonb_build_array(jsonb_build_object('plannedIndex',idx))) THEN
      RAISE EXCEPTION 'Invalid or contradictory exercise index' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  INSERT INTO public.daily_completions(user_id, local_date, revision, workout_id, mapping)
    VALUES (NEW.user_id, day, (link->>'revision')::uuid, NEW.workout_id, link)
    ON CONFLICT (user_id, local_date) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'Session already linked' USING ERRCODE = '22023'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.link_daily_completion() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER link_daily_completion AFTER UPDATE OF status ON public.logging_request_items
  FOR EACH ROW WHEN (NEW.status = 'committed' AND OLD.status <> 'committed'
    AND NEW.payload#>'{response,todaySession}' IS NOT NULL)
  EXECUTE FUNCTION public.link_daily_completion();

-- One owner-scoped snapshot, including a current canonical read. Do not apply
-- original positional mappings to a corrected or moved workout without review.
CREATE FUNCTION public.read_daily_programming(p_start date, p_end date, p_cutoff timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'owner', p.user_id, 'date', p.local_date, 'revision', p.revision, 'shownAt', CASE WHEN NOT p.existing_at_upgrade THEN p.presented_at END,
    'existingAtUpgrade', p.existing_at_upgrade,
    'prescription', p.prescription, 'feedback', p.feedback, 'acceptedAt', a.accepted_at,
    'completion', CASE WHEN c.workout_id IS NOT NULL THEN jsonb_build_object(
      'workoutId', c.workout_id, 'mapping', c.mapping, 'blocks', w.blocks,
      'needsReview', w.id IS NULL OR w.workout_date IS DISTINCT FROM p.local_date
        OR (w.capture_revision IS DISTINCT FROM 1 AND NOT EXISTS (
          SELECT FROM public.activity_revisions r WHERE r.user_id = c.user_id AND r.entity_kind = 'workout'
            AND r.original_entity_id = c.workout_id AND r.revision = 1 AND r.record->'blocks' = w.blocks
        ))
    ) END
  ) ORDER BY p.local_date, p.sequence_no), '[]'::jsonb)
  FROM public.daily_prescriptions p
  LEFT JOIN public.daily_acceptances a ON (a.user_id,a.local_date,a.revision) = (p.user_id,p.local_date,p.revision)
    AND a.accepted_at <= p_cutoff
  LEFT JOIN public.daily_completions c ON (c.user_id,c.local_date,c.revision) = (a.user_id,a.local_date,a.revision)
    AND c.linked_at <= p_cutoff
  LEFT JOIN public.workouts w ON w.id = c.workout_id AND w.user_id = c.user_id
  WHERE p.user_id = auth.uid() AND p.local_date BETWEEN p_start AND p_end AND p_end - p_start BETWEEN 0 AND 30
    AND p.presented_at <= p_cutoff;
$$;
REVOKE ALL ON FUNCTION public.read_daily_programming(date,date,timestamptz) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.read_daily_programming(date,date,timestamptz) TO authenticated;
COMMIT;
