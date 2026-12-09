BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';

DO $$
DECLARE
  column_type text;
BEGIN
  SELECT pg_catalog.format_type(atttypid, atttypmod) INTO column_type
  FROM pg_catalog.pg_attribute
  WHERE attrelid = 'public.whoop_cycles'::regclass AND attname = 'kilojoules' AND NOT attisdropped;

  IF column_type = 'numeric' THEN
    RETURN;
  END IF;
  IF column_type IN ('smallint', 'integer', 'bigint', 'real', 'double precision')
     OR column_type LIKE 'numeric(%)' THEN
    ALTER TABLE public.whoop_cycles
      ALTER COLUMN kilojoules TYPE numeric USING kilojoules::text::numeric;
  ELSE
    RAISE EXCEPTION 'Unexpected WHOOP cycle energy column type: %', column_type;
  END IF;
END;
$$;

-- A partial SCORED response can reserve the provider version with valid strain
-- and no energy. An exact timing replay may fill the missing field once.
CREATE OR REPLACE FUNCTION public.guard_whoop_provider_version()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  energy numeric;
BEGIN
  IF TG_RELID = 'public.whoop_cycles'::regclass AND NEW.provider_updated_at = OLD.provider_updated_at THEN
    IF OLD.kilojoules IS NULL
       AND NEW.kilojoules >= 0 AND NEW.kilojoules < 'Infinity'::numeric
       AND OLD.user_id = NEW.user_id AND OLD.cycle_id = NEW.cycle_id
       AND OLD.provider_score_state = 'SCORED' AND NEW.provider_score_state = 'SCORED'
       AND OLD.timing_mapping_version = NEW.timing_mapping_version
       AND OLD.provider_interval_start IS NOT NULL
       AND OLD.provider_interval_start = NEW.provider_interval_start
       AND OLD.provider_interval_end IS NOT DISTINCT FROM NEW.provider_interval_end
       AND OLD.provider_timezone_offset = NEW.provider_timezone_offset THEN
      energy := NEW.kilojoules;
      NEW := OLD;
      NEW.kilojoules := energy;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.provider_updated_at IS NULL OR NEW.provider_updated_at <= OLD.provider_updated_at THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
