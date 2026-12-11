BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.body_composition_measurements
  ALTER COLUMN body_fat_percent DROP NOT NULL,
  ADD COLUMN measured_timezone text CHECK (char_length(measured_timezone) BETWEEN 1 AND 100),
  ADD COLUMN weight_input_unit text CHECK (weight_input_unit IN ('kg', 'lb')),
  ADD COLUMN nutrition_revision uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE public.daily_targets
  ADD COLUMN nutrition_revision uuid NOT NULL DEFAULT gen_random_uuid();

-- Advance the revision for ordinary web/direct edits as well as plugin edits.
-- Retaining the plugin operation UUID identifies an exact retry of that revision.
CREATE FUNCTION public.advance_nutrition_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
  IF NEW.nutrition_revision = OLD.nutrition_revision THEN
    NEW.nutrition_revision := gen_random_uuid();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.advance_nutrition_revision() FROM PUBLIC;

CREATE TRIGGER body_composition_revision BEFORE UPDATE ON public.body_composition_measurements
  FOR EACH ROW EXECUTE FUNCTION public.advance_nutrition_revision();
CREATE TRIGGER daily_targets_revision BEFORE UPDATE ON public.daily_targets
  FOR EACH ROW EXECUTE FUNCTION public.advance_nutrition_revision();

GRANT INSERT (measured_timezone, weight_input_unit, nutrition_revision),
      UPDATE (measured_timezone, weight_input_unit, nutrition_revision)
  ON TABLE public.body_composition_measurements TO authenticated;

COMMIT;
