CREATE UNIQUE INDEX areas_owner_id_unique ON public.areas (owner_user_id, id);
CREATE UNIQUE INDEX projects_owner_id_unique ON public.projects (owner_user_id, id);
CREATE UNIQUE INDEX tasks_owner_id_unique ON public.tasks (owner_user_id, id);

CREATE TABLE public.routine_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL DEFAULT auth.uid(),
  title text NOT NULL,
  kind text NOT NULL,
  weekdays smallint[] NOT NULL,
  start_local_time time(0) NOT NULL,
  end_local_time time(0) NOT NULL,
  budget_minutes integer NOT NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  area_id uuid REFERENCES public.areas(id) ON DELETE SET NULL,
  sort_order integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT routine_blocks_owner_id_unique UNIQUE (owner_user_id, id),
  CONSTRAINT routine_blocks_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT routine_blocks_kind_check CHECK (kind IN ('core', 'optional', 'break')),
  CONSTRAINT routine_blocks_weekdays_check CHECK (
    CASE WHEN array_ndims(weekdays) = 1 THEN
      cardinality(weekdays) BETWEEN 1 AND 7
      AND array_position(weekdays, NULL) IS NULL
      AND weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
    ELSE false END
  ),
  CONSTRAINT routine_blocks_window_check CHECK (
    start_local_time < end_local_time
    AND end_local_time < TIME '24:00'
    AND extract(second FROM start_local_time) = 0
    AND extract(second FROM end_local_time) = 0
  ),
  CONSTRAINT routine_blocks_budget_check CHECK (budget_minutes >= 0),
  CONSTRAINT routine_blocks_project_owner_fk FOREIGN KEY (owner_user_id, project_id)
    REFERENCES public.projects (owner_user_id, id),
  CONSTRAINT routine_blocks_area_owner_fk FOREIGN KEY (owner_user_id, area_id)
    REFERENCES public.areas (owner_user_id, id)
);

CREATE TABLE public.daily_work_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL DEFAULT auth.uid(),
  local_date date NOT NULL,
  routine_block_id uuid REFERENCES public.routine_blocks(id) ON DELETE SET NULL,
  title text NOT NULL,
  kind text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  budget_minutes integer NOT NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  area_id uuid REFERENCES public.areas(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'planned',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_work_blocks_owner_id_unique UNIQUE (owner_user_id, id),
  CONSTRAINT daily_work_blocks_owner_date_id_unique UNIQUE (owner_user_id, local_date, id),
  CONSTRAINT daily_work_blocks_title_check CHECK (length(btrim(title)) > 0),
  CONSTRAINT daily_work_blocks_kind_check CHECK (kind IN ('core', 'optional', 'break', 'meeting')),
  CONSTRAINT daily_work_blocks_status_check CHECK (status IN ('planned', 'active', 'completed', 'skipped')),
  CONSTRAINT daily_work_blocks_window_check CHECK (starts_at < ends_at),
  CONSTRAINT daily_work_blocks_budget_check CHECK (budget_minutes >= 0),
  CONSTRAINT daily_work_blocks_routine_owner_fk FOREIGN KEY (owner_user_id, routine_block_id)
    REFERENCES public.routine_blocks (owner_user_id, id),
  CONSTRAINT daily_work_blocks_project_owner_fk FOREIGN KEY (owner_user_id, project_id)
    REFERENCES public.projects (owner_user_id, id),
  CONSTRAINT daily_work_blocks_area_owner_fk FOREIGN KEY (owner_user_id, area_id)
    REFERENCES public.areas (owner_user_id, id)
);

CREATE UNIQUE INDEX daily_work_blocks_owner_date_routine_unique
  ON public.daily_work_blocks (owner_user_id, local_date, routine_block_id)
  WHERE routine_block_id IS NOT NULL;

CREATE TABLE public.daily_work_block_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL DEFAULT auth.uid(),
  daily_work_block_id uuid NOT NULL,
  local_date date NOT NULL,
  task_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT daily_work_block_tasks_owner_date_task_unique UNIQUE (owner_user_id, local_date, task_id),
  CONSTRAINT daily_work_block_tasks_block_owner_date_fk
    FOREIGN KEY (owner_user_id, local_date, daily_work_block_id)
    REFERENCES public.daily_work_blocks (owner_user_id, local_date, id) ON DELETE CASCADE,
  CONSTRAINT daily_work_block_tasks_task_owner_fk FOREIGN KEY (owner_user_id, task_id)
    REFERENCES public.tasks (owner_user_id, id) ON DELETE CASCADE
);

CREATE INDEX daily_work_block_tasks_block_idx ON public.daily_work_block_tasks (daily_work_block_id);
CREATE INDEX daily_work_block_tasks_task_idx ON public.daily_work_block_tasks (task_id);

ALTER TABLE public.task_sessions
  ADD COLUMN work_block_id uuid REFERENCES public.daily_work_blocks(id) ON DELETE SET NULL,
  ADD CONSTRAINT task_sessions_work_block_owner_required CHECK (
    work_block_id IS NULL OR owner_user_id IS NOT NULL
  ),
  ADD CONSTRAINT task_sessions_work_block_owner_fk FOREIGN KEY (owner_user_id, work_block_id)
    REFERENCES public.daily_work_blocks (owner_user_id, id);

CREATE INDEX task_sessions_owner_work_block_idx
  ON public.task_sessions (owner_user_id, work_block_id) WHERE work_block_id IS NOT NULL;

ALTER TABLE public.routine_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_work_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_work_block_tasks ENABLE ROW LEVEL SECURITY;

CREATE POLICY routine_blocks_owner ON public.routine_blocks FOR ALL TO authenticated
  USING (owner_user_id = (SELECT auth.uid()))
  WITH CHECK (owner_user_id = (SELECT auth.uid()));
CREATE POLICY daily_work_blocks_owner ON public.daily_work_blocks FOR ALL TO authenticated
  USING (owner_user_id = (SELECT auth.uid()))
  WITH CHECK (owner_user_id = (SELECT auth.uid()));
CREATE POLICY daily_work_block_tasks_owner ON public.daily_work_block_tasks FOR ALL TO authenticated
  USING (owner_user_id = (SELECT auth.uid()))
  WITH CHECK (owner_user_id = (SELECT auth.uid()));

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.routine_blocks, public.daily_work_blocks, public.daily_work_block_tasks TO authenticated;

--> statement-breakpoint
CREATE FUNCTION public.materialize_daily_work_blocks(day_key date, projection jsonb)
RETURNS SETOF public.daily_work_blocks
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  owner_id uuid := auth.uid();
BEGIN
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(owner_id::text || ':' || day_key::text, 0)
  );
  IF NOT EXISTS (
    SELECT FROM public.daily_work_blocks WHERE owner_user_id = owner_id AND local_date = day_key
  ) THEN
    INSERT INTO public.daily_work_blocks (
      owner_user_id, local_date, routine_block_id, title, kind, starts_at, ends_at,
      budget_minutes, project_id, area_id, sort_order
    )
    SELECT owner_id, day_key, p.routine_block_id, p.title, p.kind, p.starts_at, p.ends_at,
      p.budget_minutes, p.project_id, p.area_id, p.sort_order
    FROM pg_catalog.jsonb_to_recordset(projection) AS p(
      routine_block_id uuid, title text, kind text, starts_at timestamptz, ends_at timestamptz,
      budget_minutes integer, project_id uuid, area_id uuid, sort_order integer
    )
    WHERE p.routine_block_id IS NOT NULL
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN QUERY SELECT b.* FROM public.daily_work_blocks b
    WHERE b.owner_user_id = owner_id AND b.local_date = day_key
    ORDER BY b.starts_at, b.sort_order, b.id;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.materialize_daily_work_blocks(date, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.materialize_daily_work_blocks(date, jsonb) TO authenticated;
