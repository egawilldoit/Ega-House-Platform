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

--> statement-breakpoint
CREATE FUNCTION private.enforce_work_block_timer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  block_date date;
  block_status text;
  block_kind text;
  owner_timezone text;
  segment_start timestamptz;
  segment_end timestamptz;
  requested_end timestamptz := NEW.ended_at;
BEGIN
  IF NEW.work_block_id IS NULL THEN
    IF TG_OP = 'UPDATE' AND OLD.work_block_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.daily_work_blocks
      WHERE id = OLD.work_block_id AND owner_user_id = OLD.owner_user_id
    ) THEN
      RAISE EXCEPTION 'Work block attribution is set when the timer starts' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.owner_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Work block timer requires its authenticated owner' USING ERRCODE = '42501';
  END IF;

  SELECT local_date, status, kind INTO block_date, block_status, block_kind
  FROM public.daily_work_blocks
  WHERE owner_user_id = NEW.owner_user_id AND id = NEW.work_block_id
  FOR SHARE;

  SELECT iana_timezone INTO owner_timezone
  FROM public.user_time_context WHERE user_id = NEW.owner_user_id;
  owner_timezone := coalesce(owner_timezone, 'UTC');

  IF TG_OP = 'INSERT' THEN
    IF block_date IS NULL OR block_date <> (NEW.started_at AT TIME ZONE owner_timezone)::date
        OR block_kind = 'break' OR block_status NOT IN ('planned', 'active') OR NEW.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Select an open work block on the timer start date' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.work_block_id IS DISTINCT FROM OLD.work_block_id THEN
    RAISE EXCEPTION 'Work block attribution is set when the timer starts' USING ERRCODE = '23514';
  END IF;

  IF NEW.started_at IS DISTINCT FROM OLD.started_at
      AND block_date <> (NEW.started_at AT TIME ZONE owner_timezone)::date THEN
    RAISE EXCEPTION 'Start time must stay on the attributed work block date' USING ERRCODE = '23514';
  END IF;

  IF requested_end IS NULL OR requested_end IS NOT DISTINCT FROM OLD.ended_at THEN
    RETURN NEW;
  END IF;

  segment_start := ((block_date + 1)::timestamp AT TIME ZONE owner_timezone);
  IF segment_start > NEW.started_at AND segment_start < requested_end THEN
    IF OLD.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'An attributed segment cannot be extended past its work block date' USING ERRCODE = '23514';
    END IF;
    NEW.ended_at := segment_start;
    NEW.duration_seconds := floor(extract(epoch FROM (segment_start - NEW.started_at)))::integer;
    WHILE segment_start < requested_end LOOP
      segment_end := least(
        (((segment_start AT TIME ZONE owner_timezone)::date + 1)::timestamp AT TIME ZONE owner_timezone),
        requested_end
      );
      INSERT INTO public.task_sessions (
        owner_user_id, task_id, started_at, ended_at, duration_seconds,
        actor_kind, actor_user_id, actor_agent_id, actor_label
      ) VALUES (
        NEW.owner_user_id, NEW.task_id, segment_start, segment_end,
        floor(extract(epoch FROM (segment_end - segment_start)))::integer,
        NEW.actor_kind, NEW.actor_user_id, NEW.actor_agent_id, NEW.actor_label
      );
      segment_start := segment_end;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION private.enforce_work_block_timer() FROM PUBLIC;

CREATE TRIGGER task_sessions_work_block_timer
  BEFORE INSERT OR UPDATE OF work_block_id, started_at, ended_at ON public.task_sessions
  FOR EACH ROW EXECUTE FUNCTION private.enforce_work_block_timer();

--> statement-breakpoint
CREATE FUNCTION public.check_work_block_timer_stopped()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('completed', 'skipped') AND NEW.status IS DISTINCT FROM OLD.status AND EXISTS (
    SELECT FROM public.task_sessions
    WHERE owner_user_id = NEW.owner_user_id AND work_block_id = NEW.id AND ended_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Stop the work block timer before ending the block' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.check_work_block_timer_stopped() FROM PUBLIC;

CREATE TRIGGER daily_work_blocks_timer_stopped
  BEFORE UPDATE OF status ON public.daily_work_blocks
  FOR EACH ROW EXECUTE FUNCTION public.check_work_block_timer_stopped();
