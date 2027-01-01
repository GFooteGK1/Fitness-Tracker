BEGIN;

CREATE TABLE public.coach_daily_notes (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  local_date date NOT NULL CHECK (isfinite(local_date)),
  timezone text NOT NULL CHECK (char_length(timezone) BETWEEN 1 AND 100 AND timezone ~ '[^[:space:]]'),
  note text NOT NULL CHECK (char_length(note) BETWEEN 1 AND 1000 AND note ~ '[^[:space:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX coach_daily_notes_by_day ON public.coach_daily_notes (user_id, local_date, created_at DESC);

ALTER TABLE public.coach_daily_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_daily_notes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.coach_daily_notes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT (user_id, request_id, local_date, timezone, note) ON public.coach_daily_notes TO authenticated;
CREATE POLICY daily_notes_read ON public.coach_daily_notes
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY daily_notes_add ON public.coach_daily_notes
  FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

COMMIT;
