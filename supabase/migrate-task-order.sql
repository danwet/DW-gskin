-- Volgorde van persoonlijke to-do's (sleep-reorder). Uitvoeren in de Supabase SQL-editor.

alter table public.dw_tasks add column if not exists sort_order integer;
