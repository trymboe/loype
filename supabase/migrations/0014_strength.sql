-- Strength training: your own exercises (the built-in library lives in code), routines (templates),
-- a program that schedules routines around the running plan, sessions (planned or logged) and one
-- row per logged set for history and progress. Exercise ids are text: a built-in slug or a
-- custom_exercises uuid. Writes go through the server (service role) after checking the session
-- user; the athlete can read their own rows. All additive: nothing existing changes.

create table public.custom_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  equipment text not null,
  tracking text not null,
  pattern text not null,
  primary_muscles text[] not null default '{}',
  secondary_muscles text[] not null default '{}',
  unilateral boolean not null default false,
  cue text,
  -- the app it was created from in an import, e.g. 'strong'
  import_source text,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
create index custom_exercises_user_idx on public.custom_exercises (user_id);

create table public.strength_programs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'archived')),
  program_version text not null,
  config jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index strength_programs_one_active on public.strength_programs (user_id) where status = 'active';
create trigger t_strength_programs_touch before update on public.strength_programs for each row execute function public.touch_updated_at();

create table public.strength_routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  program_id uuid references public.strength_programs (id) on delete set null,
  name text not null check (length(name) between 1 and 80),
  focus text,
  -- leg-heavy: the scheduler keeps it off the day before a long run or quality session
  heavy_legs boolean not null default false,
  notes text,
  exercises jsonb not null default '[]'::jsonb,
  position int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index strength_routines_user_idx on public.strength_routines (user_id, position);
create index strength_routines_program_idx on public.strength_routines (program_id);
create trigger t_strength_routines_touch before update on public.strength_routines for each row execute function public.touch_updated_at();

create table public.strength_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  program_id uuid references public.strength_programs (id) on delete set null,
  routine_id uuid references public.strength_routines (id) on delete set null,
  date date not null,
  title text not null,
  status text not null default 'planned' check (status in ('planned', 'completed', 'skipped')),
  -- program: placed by the scheduler (moved again when the running plan changes); athlete: you placed or logged it
  source text not null default 'athlete' check (source in ('program', 'athlete')),
  modifier text not null default 'normal' check (modifier in ('normal', 'light', 'deload')),
  note text,
  exercises jsonb not null default '[]'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  duration_s int,
  total_volume_kg double precision,
  set_count int,
  rpe real check (rpe between 1 and 10),
  notes text,
  -- the watch recording of this workout: heart rate and effort from the watch, sets from the app
  watch_source_id uuid references public.raw_activity_sources (id) on delete set null,
  watch_started_at timestamptz,
  watch_finished_at timestamptz,
  watch_duration_s int,
  avg_hr real,
  max_hr real,
  calories int,
  -- true while the exercises are only what the watch counted (nothing logged in the app yet)
  watch_only boolean not null default false,
  -- history from another app: which one, and its key for the workout, so importing again adds only what's new
  import_source text,
  import_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index strength_sessions_watch_idx on public.strength_sessions (watch_source_id) where watch_source_id is not null;
create unique index strength_sessions_import_idx on public.strength_sessions (user_id, import_source, import_key) where import_source is not null;
create index strength_sessions_user_date_idx on public.strength_sessions (user_id, date);
-- two page loads scheduling at once must not place the same session twice
create unique index strength_sessions_program_day on public.strength_sessions (program_id, date) where source = 'program' and status = 'planned';
create index strength_sessions_program_idx on public.strength_sessions (program_id);
create index strength_sessions_routine_idx on public.strength_sessions (routine_id);
create trigger t_strength_sessions_touch before update on public.strength_sessions for each row execute function public.touch_updated_at();

create table public.strength_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null references public.strength_sessions (id) on delete cascade,
  date date not null,
  exercise_id text not null,
  exercise_index int not null,
  set_index int not null,
  kind text not null default 'working' check (kind in ('warmup', 'working', 'drop', 'failure')),
  weight_kg double precision,
  reps int check (reps >= 0),
  duration_s int check (duration_s >= 0),
  distance_m double precision check (distance_m >= 0),
  rpe real check (rpe between 1 and 10),
  e1rm_kg double precision,
  is_pr boolean not null default false
);
create index strength_sets_user_exercise_idx on public.strength_sets (user_id, exercise_id, date);
create index strength_sets_session_idx on public.strength_sets (session_id);
create index strength_sets_user_date_idx on public.strength_sets (user_id, date);

do $$
declare t text;
begin
  foreach t in array array['custom_exercises', 'strength_programs', 'strength_routines', 'strength_sessions', 'strength_sets'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (user_id = (select auth.uid()))', t || '_select_own', t);
  end loop;
end $$;
