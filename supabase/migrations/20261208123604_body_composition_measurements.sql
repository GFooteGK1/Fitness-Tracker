BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE public.body_composition_measurements (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  measured_on date NOT NULL CHECK (measured_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
  weight_kg numeric(6,3) NOT NULL CHECK (weight_kg BETWEEN 20 AND 500),
  body_fat_percent numeric(5,2) NOT NULL CHECK (body_fat_percent > 0 AND body_fat_percent < 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE INDEX body_composition_measurements_owner_date_idx
  ON public.body_composition_measurements (user_id, measured_on DESC, created_at DESC, id DESC);

ALTER TABLE public.body_composition_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.body_composition_measurements FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.body_composition_measurements FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.body_composition_measurements TO authenticated;
GRANT INSERT (id, measured_on, weight_kg, body_fat_percent)
  ON TABLE public.body_composition_measurements TO authenticated;
GRANT UPDATE (measured_on, weight_kg, body_fat_percent)
  ON TABLE public.body_composition_measurements TO authenticated;

CREATE POLICY body_composition_read_owned
  ON public.body_composition_measurements FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE POLICY body_composition_insert_owned
  ON public.body_composition_measurements FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY body_composition_update_owned
  ON public.body_composition_measurements FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

COMMIT;
