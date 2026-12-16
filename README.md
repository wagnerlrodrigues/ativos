# PulseQuant

Análise de mercado B3 em arquivo único (`index.html`), publicado via GitHub Pages:
https://wagnerlrodrigues.github.io/ativos/

## Como rodar

Abra o `index.html` no navegador ou acesse a página publicada. Não há build.
Dependências de CDN: Tailwind, Chart.js e Supabase JS.

## Abas

- **Dashboard** — sinais, calendário de janela (respeita fins de semana e feriados
  nacionais) e alertas. Sinal expirado perde o selo de compra.
- **Carteira** — posições registradas, P&L só com cotação real (sem cotação, mostra
  "sem cotação" em vez de inventar), calculadora de position sizing.
- **Mercado B3** — cotações reais da Brapi com fonte, horário e atraso; projeção
  só após analisar o histórico real de 10 anos.
- **Histórico Real** — 10 anos de pregões com preço ajustado (proventos
  reinvestidos), sazonalidade, probabilidades por bootstrap, calendário de
  melhor mês de compra e dividendos (data-com, data ex, pagamento, inclusive
  provento futuro anunciado).
- **Notícias** — coleta RSS com data de publicação da fonte; selo "recente" só
  para notícia publicada há menos de 2h.
- **Calibração** — pesos do índice heurístico de notícias. **Não é probabilidade
  estatística validada nem tem backtest**; probabilidade real fica no Histórico
  Real (bootstrap do passado, que também não é promessa de retorno).
- **Compras & Feedback** — histórico das suas operações e acurácia registrada.

## Fontes de dados e cadência

| Área | Fonte | Atualização |
| --- | --- | --- |
| Cotações B3 | Brapi | abertura da página + 1x/min no pregão (aba visível) |
| Dólar / BTC | AwesomeAPI | abertura + a cada 5 min |
| Selic | BCB (SGS 432) | abertura + a cada 5 min (valor muda só em reunião do Copom) |
| IBOV / IFIX (proxy XFIX11) | Brapi | junto do macro; sem dado, mostra "—" |
| Notícias | RSS via proxies CORS | coleta automática configurável (padrão 15 min) e ao abrir se vencida |

Todo número exibido carrega fonte e horário; a faixa superior mostra a idade das
cotações e do macro. Sem dado real, o campo fica vazio/"—" — o app não simula
preço, notícia, evento econômico nem histórico.

## Token Brapi (opcional)

Sem token, a Brapi libera só PETR4, VALE3, ITUB4 e MGLU3. Com o token gratuito
(brapi.dev), qualquer papel da B3 carrega. O token fica **só no seu navegador**
(localStorage): nunca vai para o código, para links nem para o sync.
O mesmo vale para a chave do Gemini (análise de notícias por IA, opcional;
sem chave, usa o índice heurístico local rotulado como tal).

## Supabase (opcional)

- **Sync** (`pulsequant_workspaces`, RLS authenticated-only): sincroniza seus
  dados entre aparelhos quando você faz login. Sem login, tudo fica no navegador.
- **Coletor** (`supabase/`): Edge Function + tabelas de leitura pública +
  Realtime que busca Brapi/BCB/RSS no servidor. É opcional — o front funciona
  sem ele e só aproveita se estiver no ar. Deploy: ver `supabase/README.md`.

## Limitações honestas

- Cotações gratuitas têm atraso de minutos (o app mostra o atraso da fonte).
- Probabilidades do bootstrap descrevem o passado; não garantem retorno futuro.
- O índice de notícias/calibrar é heurística sem backtest.
- Calendário de pregão cobre feriados nacionais fixos e móveis (Carnaval,
  Sexta-feira Santa, Corpus Christi); não cobre recessos pontuais da B3.
- Agenda macro oficial (Copom etc.) não é gerada pelo app: use o link do BCB.
  A agenda exibida é de proventos anunciados pela fonte.
