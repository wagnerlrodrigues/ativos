-- PulseQuant — Agendamento do coletor (pg_cron + pg_net + Vault)
-- ---------------------------------------------------------------------------
-- Rode no SQL Editor do Supabase DEPOIS de:
--   1. criar as tabelas (supabase/migrations/20261210_collector.sql),
--   2. publicar a Edge Function e configurar os segredos dela.
--
-- O cron chama a função por HTTP. A URL do projeto e o COLLECTOR_SECRET
-- ficam no Vault, nunca escritos neste SQL. A função confere o header
-- x-collector-secret e responde 401 sem ele.
--
-- Horário: B3, seg–sex, 10h–17h BRT = 13h–20h UTC (sem horário de verão
-- no Brasil desde 2019; confira o offset se o UTC mudar). Fora do pregão
-- o coletor não roda — não há cotação nova para buscar.
--
-- Frequência e cota: a cada 15 min, com 8 tickers, 1 req por ticker:
--   8 × 4/h × 7h × 22 dias ≈ 4.900 req/mês na Brapi.
-- Se o seu plano gratuito for de 1.000 req/mês, troque '*/15' por '*/60'
-- (1x por hora ≈ 1.200 req/mês) ou reduza PULSEQUANT_TICKERS.
-- Plano pago da Brapi aceita vários tickers por chamada e atraso menor;
-- aí dá para usar '*/5' com segurança de cota.

-- 1. Extensões (rode uma vez por projeto).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. Segredos no Vault (rode uma vez; troque os valores entre aspas).
--    O segundo é o MESMO valor de COLLECTOR_SECRET da Edge Function.
select vault.create_secret('https://SEU-PROJETO.supabase.co', 'pulsequant_project_url');
select vault.create_secret('TROQUE-POR-UM-SEGREDO-FORTE', 'pulsequant_collector_secret');

-- 3. Agendamento: a cada 15 min, seg–sex, 13h–20h UTC.
select cron.schedule(
  'pulsequant-collector',
  '*/15 13-20 * * 1-5',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'pulsequant_project_url')
           || '/functions/v1/pulsequant-collector',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-collector-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'pulsequant_collector_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);

-- Para ver os agendamentos:  select * from cron.job;
-- Para remover:               select cron.unschedule('pulsequant-collector');
-- Para testar fora do horário: rode o curl do README com o segredo.
