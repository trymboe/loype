-- Coach memory: short notes the coach keeps about the athlete across
-- conversations (injuries and niggles, constraints, goals beyond the plan,
-- how they like to be coached). The coach adds, rewrites and removes them
-- itself; the athlete can see, edit and delete every note on the Coach memory
-- page. Every chat starts with the current notes.
-- Additive: no existing table changes.

create table public.coach_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  category text not null check (category in ('health', 'goals', 'schedule', 'preferences', 'background', 'other')),
  text text not null check (char_length(text) between 1 and 400),
  -- who last wrote it: the coach (in a chat) or the athlete (on the memory page)
  source text not null default 'coach' check (source in ('coach', 'athlete')),
  conversation_id uuid references public.coach_conversations (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index coach_memories_user_idx on public.coach_memories (user_id, created_at);
create index coach_memories_conversation_idx on public.coach_memories (conversation_id);
create trigger t_coach_memories_touch before update on public.coach_memories for each row execute function public.touch_updated_at();

-- Writes go through the server (service role) after checking the session user.
alter table public.coach_memories enable row level security;
create policy coach_memories_select_own on public.coach_memories for select using (user_id = (select auth.uid()));
