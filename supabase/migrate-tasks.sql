-- Persoonlijke to-do's. Uitvoeren in de Supabase SQL-editor.

create table if not exists public.dw_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  title text not null,
  notes text not null default '',
  list_id text not null default 'local',
  list_name text not null default 'Mijn taken',
  due_date date,
  due_time text,
  time_zone text not null default 'Europe/Amsterdam',
  completed boolean not null default false,
  completed_at timestamptz,
  provider text not null default 'local',
  external_id text,
  external_list_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists dw_tasks_user_idx on public.dw_tasks (user_id, completed, due_date);
create index if not exists dw_tasks_external_idx on public.dw_tasks (user_id, provider, external_id);

-- Providerkeuze en standaardlijst per account. Tokens blijven server-side.
create table if not exists public.dw_task_settings (
  user_id text primary key,
  provider text not null default 'local',
  provider_email text,
  refresh_token_encrypted text,
  default_list_id text,
  default_list_name text,
  status text not null default 'disconnected',
  connected_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.dw_tasks enable row level security;
alter table public.dw_task_settings enable row level security;
