-- PulseQuant — Tabelas do coletor (Edge Function + pg_cron + Realtime)
-- Rode no SQL Editor do Supabase (ou via `supabase db push`).
-- Estas tabelas guardam DADOS PÚBLICOS DE MERCADO (cotações, macro, notícias),
-- não dados do usuário. Por isso a leitura é pública, mas ninguém escreve
-- nelas pelo cliente: só a Edge Function, com a service_role key, insere
-- ou atualiza. Isso é diferente da tabela pulsequant_workspaces, que guarda
-- os dados pessoais e continua com a policy "Acesso apenas do dono".

create table if not exists public.pulsequant_quotes (
  ticker text primary key,
  name text,
  price numeric not null,
  change_day numeric not null default 0,
  min_52w numeric,
  max_52w numeric,
  pl numeric,
  currency text not null default 'R$',
  source text not null default 'Brapi',
  updated_at timestamptz not null default now()
);

create table if not exists public.pulsequant_macro (
  key text primary key,
  label text not null,
  value text not null,
  change_pct numeric,
  source text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.pulsequant_news (
  id text primary key,
  title text not null,
  link text not null,
  source text not null,
  published_at timestamptz,
  summary text,
  created_at timestamptz not null default now()
);
create index if not exists idx_pulsequant_news_published
  on public.pulsequant_news (published_at desc);

-- RLS: leitura pública, escrita só via service_role (Edge Function).
alter table public.pulsequant_quotes enable row level security;
alter table public.pulsequant_macro enable row level security;
alter table public.pulsequant_news enable row level security;

drop policy if exists "Leitura pública de cotações" on public.pulsequant_quotes;
create policy "Leitura pública de cotações"
  on public.pulsequant_quotes for select to anon, authenticated using (true);

drop policy if exists "Leitura pública de macro" on public.pulsequant_macro;
create policy "Leitura pública de macro"
  on public.pulsequant_macro for select to anon, authenticated using (true);

drop policy if exists "Leitura pública de notícias" on public.pulsequant_news;
create policy "Leitura pública de notícias"
  on public.pulsequant_news for select to anon, authenticated using (true);

-- Realtime: sem isso o front não recebe postgres_changes.
-- REPLICA IDENTITY FULL faz o UPDATE chegar com a linha completa.
alter table public.pulsequant_quotes replica identity full;
alter table public.pulsequant_news replica identity full;
alter publication supabase_realtime add table public.pulsequant_quotes;
alter publication supabase_realtime add table public.pulsequant_news;
alter publication supabase_realtime add table public.pulsequant_macro;
