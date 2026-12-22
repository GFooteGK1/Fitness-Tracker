-- Athlete-authored calendar. Never issue, relabel or accept a supervised proposal.
BEGIN;
CREATE TABLE public.chat_training_weeks (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  starts_on date NOT NULL CHECK (extract(isodow FROM starts_on) = 1),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  timezone text NOT NULL,
  basis jsonb NOT NULL,
  week jsonb NOT NULL CHECK (jsonb_typeof(week) = 'object' AND week ? 'playbook' AND week ? 'days'
    AND jsonb_typeof(week->'days') = 'array' AND jsonb_array_length(week->'days') = 7
    AND octet_length(week::text) <= 48000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  activated_at timestamptz,
  PRIMARY KEY (user_id, starts_on, version),
  UNIQUE (user_id, request_id),
  UNIQUE (revision)
);
CREATE UNIQUE INDEX chat_week_one_activation ON public.chat_training_weeks(user_id, starts_on)
  WHERE activated_at IS NOT NULL;
ALTER TABLE public.chat_training_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_training_weeks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_training_weeks FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.chat_training_weeks TO authenticated;
CREATE POLICY read_own ON public.chat_training_weeks FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE TRIGGER coaching_write_pause BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON public.chat_training_weeks FOR EACH STATEMENT EXECUTE FUNCTION public.assert_coaching_writes_open();

-- The server derives the owner from the verified session and validates the complete
-- prescription. A save receipt deliberately omits the activation revision. Reopen
-- the week to get the latest immutable revision and its exact seven dates.
CREATE FUNCTION public.chat_training_week(p_owner uuid, p_start date, p_zone text,
  p_action text, p_request uuid, p_expected jsonb, p_week jsonb, p_revision uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  today date;
  first_day date;
  current_week public.chat_training_weeks;
  prior public.chat_training_weeks;
  program public.training_programs;
  base public.training_plan_versions;
  context_version bigint;
  snapshot jsonb;
  blocked text;
  result jsonb;
BEGIN
  IF p_owner IS NULL OR p_start IS NULL OR extract(isodow FROM p_start) <> 1
    OR p_zone IS NULL OR p_action IS NULL OR p_action NOT IN ('read','save','activate') THEN
    RAISE EXCEPTION 'Invalid week' USING ERRCODE='22023';
  END IF;
  IF p_action <> 'read' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text || '/chat-week',0));
  END IF;
  today := (clock_timestamp() AT TIME ZONE p_zone)::date;
  SELECT * INTO current_week FROM public.chat_training_weeks
    WHERE user_id=p_owner AND starts_on=p_start ORDER BY version DESC LIMIT 1;

  IF p_action='save' THEN
    SELECT * INTO prior FROM public.chat_training_weeks WHERE user_id=p_owner AND request_id=p_request;
    IF FOUND THEN
      IF (prior.starts_on,prior.timezone,prior.basis,prior.week) IS DISTINCT FROM (p_start,p_zone,p_expected,p_week)
        THEN RAISE EXCEPTION 'Changed replay' USING ERRCODE='P0001'; END IF;
      RETURN jsonb_build_object('version',prior.version,'current',prior.revision=current_week.revision);
    END IF;
  END IF;
  IF p_action='activate' AND current_week.revision=p_revision AND current_week.timezone=p_zone
     AND current_week.activated_at IS NOT NULL THEN
    RETURN jsonb_build_object('revision',current_week.revision);
  END IF;

  -- Serialize with changes to the original program and coach evidence. An old,
  -- expired program may remain the safety authority without controlling dates.
  SELECT * INTO program FROM public.training_programs WHERE user_id=p_owner AND status='active' FOR SHARE;
  IF (SELECT count(*) FROM public.training_programs WHERE user_id=p_owner AND status='active') > 1 THEN
    blocked := 'conflicting_programs';
  ELSIF program.id IS NOT NULL THEN
    SELECT * INTO base FROM public.training_plan_versions WHERE id=program.active_plan_version_id
      AND program_id=program.id AND user_id=p_owner AND status='accepted' FOR SHARE;
    IF base.id IS NULL OR coalesce(base.window_end,program.end_date,'infinity'::date) >= p_start THEN
      blocked := 'existing_program';
    ELSIF (SELECT action FROM public.coach_weekly_reviews WHERE user_id=p_owner AND program_id=program.id
      AND base_plan_version_id=base.id ORDER BY review_revision DESC LIMIT 1) IN ('recover','pause_review')
      OR EXISTS (SELECT FROM public.coach_checkins WHERE user_id=p_owner AND program_id=program.id
        AND plan_version_id=base.id AND checkin_type='session' AND responses->>'pain'='concerning') THEN
      blocked := 'safety_review';
    END IF;
  END IF;
  SELECT revision INTO context_version FROM public.coach_context_revisions WHERE user_id=p_owner FOR SHARE;
  -- A review deadline can pass without advancing the owner's revision.
  IF EXISTS (
    SELECT FROM (
      SELECT DISTINCT ON (memory_key) * FROM public.coach_memories
      WHERE user_id=p_owner AND memory_key IN ('training_intent','training_constraints')
      ORDER BY memory_key,version DESC
    ) m WHERE m.status='confirmed' AND (
      m.confirmed_at > clock_timestamp() OR m.effective_from > clock_timestamp()
      OR m.effective_until <= clock_timestamp()
      OR (m.review_after <= clock_timestamp() AND (m.last_reviewed_at IS NULL
        OR m.last_reviewed_at < m.review_after OR m.last_reviewed_at > clock_timestamp())))
  ) THEN blocked := 'review_requirements'; END IF;
  first_day := greatest(today,p_start);
  IF today BETWEEN p_start AND p_start+6 THEN
    -- Daily acceptance locks this same row. Preserve an existing Today draft
    -- even if the athlete has not yet confirmed it. Never backfill a workout.
    PERFORM 1 FROM public.coach_daily_checkins
      WHERE user_id=p_owner AND local_date=today FOR SHARE;
    IF EXISTS (SELECT FROM public.coach_daily_checkins
          WHERE user_id=p_owner AND local_date=today AND session_draft IS NOT NULL)
      OR EXISTS (SELECT FROM public.daily_acceptances WHERE user_id=p_owner AND local_date=today)
      OR EXISTS (SELECT FROM public.workouts WHERE user_id=p_owner AND workout_date=today AND execution_status='completed')
      THEN first_day := today+1; END IF;
  END IF;
  IF first_day > p_start+6 OR p_start > today + (8-extract(isodow FROM today)::int) THEN
    blocked := coalesce(blocked,'outside_current_or_next_week');
  END IF;
  snapshot := jsonb_build_object('contextRevision',coalesce(context_version,0),
    'basePlanId',base.id,'effectiveFrom',first_day,'version',coalesce(current_week.version,0));

  IF p_action='read' THEN
    result := jsonb_build_object('localDate',today,'basis',snapshot,'blocked',blocked);
    IF current_week.revision IS NULL THEN RETURN result || jsonb_build_object('status','empty'); END IF;
    RETURN result || jsonb_build_object('status',CASE
      WHEN current_week.activated_at IS NOT NULL AND today <= p_start+6 AND
        (current_week.basis->'basePlanId' IS DISTINCT FROM snapshot->'basePlanId'
          OR blocked IN ('conflicting_programs','existing_program')) THEN 'superseded'
      WHEN current_week.activated_at IS NOT NULL THEN 'accepted'
      WHEN current_week.timezone<>p_zone OR (current_week.basis-'version') IS DISTINCT FROM (snapshot-'version') THEN 'stale'
      ELSE 'draft' END,
      'revision',current_week.revision,'requestId',current_week.request_id,'week',current_week.week,
      'timezone',current_week.timezone,'effectiveFrom',current_week.basis->'effectiveFrom',
      'activatedAt',current_week.activated_at);
  END IF;
  IF blocked IS NOT NULL OR current_week.activated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Week unavailable' USING ERRCODE='P0001';
  END IF;
  IF p_action='save' THEN
    IF p_expected IS DISTINCT FROM snapshot OR p_request IS NULL OR p_week IS NULL THEN
      RAISE EXCEPTION 'Stale draft' USING ERRCODE='P0001';
    END IF;
    INSERT INTO public.chat_training_weeks(user_id,starts_on,timezone,request_id,version,basis,week)
      VALUES(p_owner,p_start,p_zone,p_request,coalesce(current_week.version,0)+1,snapshot,p_week)
      RETURNING * INTO current_week;
    RETURN jsonb_build_object('version',current_week.version,'current',true);
  END IF;
  IF p_revision IS NULL OR current_week.revision IS DISTINCT FROM p_revision
    OR current_week.timezone IS DISTINCT FROM p_zone
    OR (current_week.basis-'version') IS DISTINCT FROM (snapshot-'version') THEN
    RAISE EXCEPTION 'Reopen the latest week' USING ERRCODE='P0001';
  END IF;
  UPDATE public.chat_training_weeks SET activated_at=clock_timestamp()
    WHERE user_id=p_owner AND revision=p_revision AND activated_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Activation conflict' USING ERRCODE='P0001'; END IF;
  RETURN jsonb_build_object('revision',p_revision);
END $$;
REVOKE ALL ON FUNCTION public.chat_training_week(uuid,date,text,text,uuid,jsonb,jsonb,uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.chat_training_week(uuid,date,text,text,uuid,jsonb,jsonb,uuid) TO service_role;
COMMIT;
