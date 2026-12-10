# PulseQuant — Coletor em tempo real (Supabase)

Coleta de mercado no servidor, em vez de no navegador: uma Edge Function
busca Brapi, AwesomeAPI, BCB e RSS, grava em tabelas do Supabase, o
`pg_cron` chama a função no pregão e o front assina as tabelas com
Supabase Realtime. O navegador só lê e escuta — não busca mais cotação
por conta própria quando o coletor já tem dados.

## Arquitetura

```
Brapi / AwesomeAPI / BCB / RSS
        │  (Edge Function, chaves em segredo)
        ▼
pg_cron ──► pulsequant-collector ──► pulsequant_quotes / _macro / _news
                                              │  (Realtime: postgres_changes)
                                              ▼
                                   index.html (snapshot + assinatura)
```

## Arquivos

- `functions/pulsequant-collector/index.ts` — a Edge Function.
- `migrations/20261210_collector.sql` — tabelas, RLS (leitura pública,
  escrita só via service_role) e Realtime.
- `sql/schedule_collector.sql` — `pg_cron` a cada 15 min, seg–sex, 13h–20h UTC.
- `config.toml` — `verify_jwt = false` só para o coletor (o pg_cron não
  tem JWT de usuário; a autenticação é o `x-collector-secret`).

## Deploy (precisa do Supabase CLI e do projeto criado)

```bash
# 1. Tabelas (no SQL Editor do Supabase, ou via CLI)
#    Cole o conteúdo de migrations/20261210_collector.sql e rode.

# 2. Segredos da função (nunca no git)
supabase link --project-ref SEU-PROJETO
supabase secrets set COLLECTOR_SECRET='troque-por-um-segredo-forte'
supabase secrets set BRAPI_TOKEN='seu-token-brapi'   # opcional no início
# PULSEQUANT_TICKERS é opcional; o padrão já vem na função.

# 3. Publicar a função
supabase functions deploy pulsequant-collector

# 4. Agendar (no SQL Editor)
#    Cole sql/schedule_collector.sql, troque a URL do projeto e o segredo
#    (o MESMO valor de COLLECTOR_SECRET), e rode.
```

## Testar antes de agendar

```bash
curl -X POST https://SEU-PROJETO.supabase.co/functions/v1/pulsequant-collector \
  -H "x-collector-secret: troque-por-um-segredo-forte" \
  -H "Content-Type: application/json" -d '{}'
# Esperado: {"ok":true,"quotesUpserted":8,"newsUpserted":...,"errors":[]}
```

Depois confira no Table Editor se `pulsequant_quotes` e
`pulsequant_news` têm linhas, e abra o site: o selo ao lado de
"Atualizar Macro" deve mostrar "Coletor: ao vivo".

## Cota e frequência

A Brapi gratuita aceita 1 ativo por requisição e tem limite mensal
baixo. O coletor faz 1 req por ticker, por execução. Com 8 tickers:

| Intervalo | Req/mês (pregão, 22 dias) |
| --- | --- |
| 15 min | ~4.900 |
| 30 min | ~2.450 |
| 60 min | ~1.200 |

Se o seu plano for de 1.000 req/mês, use 60 min ou reduza os tickers
(`PULSEQUANT_TICKERS=PETR4,VALE3,ITUB4`). Plano pago aceita vários
tickers por chamada e tem atraso menor (5 min em vez de 15–30 min).
A B3 não oferece dado tick a tick gratuito: o atraso mínimo da Brapi
é de 15 minutos no plano básico.

## O que ainda NÃO está aqui (próximos passos)

- **Análise Gemini no servidor:** hoje a IA continua no navegador.
  O próximo passo é a função chamar o Gemini (com a chave em segredo)
  quando chegar notícia nova e gravar a análise pronta.
- **Histórico intradiário:** `pulsequant_quotes` guarda só o último
  valor por ticker. Para gráfico intradiário, crie uma tabela de
  histórico com `(ticker, collected_at)` e retenção por dias.
- **Alertas no servidor:** comparar preço novo com a zona verde e
  inserir em uma tabela de alertas, em vez de calcular só na tela.
