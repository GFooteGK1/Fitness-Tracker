-- Staged proposal for the Greg-only workout-save pilot. Run only on disposable fixtures
-- until the production migration, account binding and credentials receive approval.
BEGIN;

CREATE SCHEMA IF NOT EXISTS workout_outcome_private;
REVOKE ALL ON SCHEMA workout_outcome_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA workout_outcome_private TO service_role;

CREATE TABLE IF NOT EXISTS workout_outcome_private.operations (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  environment text NOT NULL CHECK (environment IN ('controlled', 'production')),
  operation_id uuid NOT NULL,
  reference uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  PRIMARY KEY (owner_id, environment, operation_id)
);

CREATE TABLE IF NOT EXISTS workout_outcome_private.events (
  owner_id uuid NOT NULL,
  environment text NOT NULL,
  operation_id uuid NOT NULL,
  attempt_id uuid NOT NULL,
  event_cursor bigint NOT NULL CHECK (event_cursor > 0),
  outcome text NOT NULL CHECK (outcome IN ('verified', 'confirmed_duplicate', 'confirmed_mismatch', 'unverified')),
  request_status text NOT NULL CHECK (request_status IN ('completed', 'rejected', 'unconfirmed')),
  elapsed_ms double precision NOT NULL CHECK (elapsed_ms >= 0 AND elapsed_ms < 'Infinity'::double precision),
  observed_at timestamptz NOT NULL CHECK (isfinite(observed_at)),
  PRIMARY KEY (owner_id, environment, event_cursor),
  UNIQUE (owner_id, environment, attempt_id),
  FOREIGN KEY (owner_id, environment, operation_id)
    REFERENCES workout_outcome_private.operations ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS workout_outcome_events_operation_idx
  ON workout_outcome_private.events (owner_id, environment, operation_id);

ALTER TABLE workout_outcome_private.operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_outcome_private.operations FORCE ROW LEVEL SECURITY;
ALTER TABLE workout_outcome_private.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE workout_outcome_private.events FORCE ROW LEVEL SECURITY;
REVOKE ALL ON workout_outcome_private.operations, workout_outcome_private.events
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON workout_outcome_private.operations, workout_outcome_private.events TO service_role;

CREATE OR REPLACE FUNCTION public.append_workout_save_outcome(
  p_owner uuid, p_environment text, p_operation_id uuid, p_attempt_id uuid,
  p_outcome text, p_request_status text, p_elapsed_ms double precision, p_observed_at timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  existing workout_outcome_private.events%ROWTYPE;
  next_cursor bigint;
BEGIN
  -- Serialize only this feed until commit. A reader can never advance past an
  -- earlier uncommitted cursor. The clock and the arrival order can disagree.
  PERFORM pg_advisory_xact_lock(hashtextextended('workout-outcome:' || p_owner::text || ':' || p_environment, 0));

  SELECT e.* INTO existing FROM workout_outcome_private.events e
    WHERE e.owner_id = p_owner AND e.environment = p_environment AND e.attempt_id = p_attempt_id;
  IF FOUND THEN
    IF ROW(existing.operation_id, existing.outcome, existing.request_status, existing.elapsed_ms, existing.observed_at)
      IS DISTINCT FROM ROW(p_operation_id, p_outcome, p_request_status, p_elapsed_ms, p_observed_at) THEN
      RAISE EXCEPTION 'Conflicting workout outcome attempt' USING ERRCODE = '22023';
    END IF;
    RETURN existing.event_cursor::text;
  END IF;

  INSERT INTO workout_outcome_private.operations (owner_id, environment, operation_id)
    VALUES (p_owner, p_environment, p_operation_id)
    ON CONFLICT (owner_id, environment, operation_id) DO NOTHING;
  SELECT coalesce(max(e.event_cursor), 0) + 1 INTO next_cursor FROM workout_outcome_private.events e
    WHERE e.owner_id = p_owner AND e.environment = p_environment;
  INSERT INTO workout_outcome_private.events
    (owner_id, environment, operation_id, attempt_id, event_cursor, outcome, request_status, elapsed_ms, observed_at)
    VALUES (p_owner, p_environment, p_operation_id, p_attempt_id, next_cursor,
      p_outcome, p_request_status, p_elapsed_ms, p_observed_at);
  RETURN next_cursor::text;
END
$$;

CREATE OR REPLACE FUNCTION public.read_workout_save_outcomes(
  p_owner uuid, p_environment text, p_after bigint, p_limit integer
) RETURNS TABLE (
  event_cursor text, reference uuid, attempt_id uuid, outcome text, request_status text,
  elapsed_ms double precision, observed_at timestamptz
) LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF p_after IS NULL OR p_after < 0 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Invalid workout outcome page' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT e.event_cursor::text, o.reference, e.attempt_id, e.outcome, e.request_status, e.elapsed_ms, e.observed_at
    FROM workout_outcome_private.events e
    JOIN workout_outcome_private.operations o USING (owner_id, environment, operation_id)
    WHERE e.owner_id = p_owner AND e.environment = p_environment AND e.event_cursor > p_after
    ORDER BY e.event_cursor LIMIT p_limit;
END
$$;

REVOKE ALL ON FUNCTION public.append_workout_save_outcome(uuid,text,uuid,uuid,text,text,double precision,timestamptz),
  public.read_workout_save_outcomes(uuid,text,bigint,integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.append_workout_save_outcome(uuid,text,uuid,uuid,text,text,double precision,timestamptz),
  public.read_workout_save_outcomes(uuid,text,bigint,integer) TO service_role;

COMMIT;