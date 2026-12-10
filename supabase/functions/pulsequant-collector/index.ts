// PulseQuant — Coletor de mercado (Supabase Edge Function, Deno)
// ---------------------------------------------------------------------------
// O que faz, a cada execução (chamada pelo pg_cron):
//   1. Cotações B3, um ticker por requisição (plano gratuito da Brapi só
//      aceita 1 ativo por chamada; planos pagos aceitam vários em lote).
//   2. Dólar (AwesomeAPI) e Selic (BCB, série SGS 432).
//   3. Notícias de RSS (Google News + InfoMoney), sem proxy de CORS —
//      no servidor não há CORS, então o fetch é direto.
//   4. Grava tudo em pulsequant_quotes / pulsequant_macro / pulsequant_news.
//      O front assina essas tabelas com Supabase Realtime e atualiza sozinho.
//
// Segurança:
//   - Nenhuma chave fica neste arquivo. BRAPI_TOKEN e COLLECTOR_SECRET
//     são segredos da Edge Function (supabase secrets set ...).
//   - A função exige o header x-collector-secret. Sem ele, responde 401.
//   - SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY já existem no ambiente
//     da Edge Function; não cole esses valores aqui nem no git.
//   - A chave Gemini NÃO é usada aqui (v1). A análise por IA continua
//     no navegador por enquanto; mover para o servidor é o próximo passo.
//
// Cota (leia antes de agendar): Brapi gratuita tem limite baixo de
// requisições/mês. Com 8 tickers, 1 req por ticker, a cada 15 min,
// em pregão (seg–sex, ~7h/dia): 8 × 4/h × 7h × 22 dias ≈ 4.900 req/mês.
// Ajuste PULSEQUANT_TICKERS e o cron em supabase/sql/schedule_collector.sql
// ao seu plano. Fora do pregão o cron não roda (ver o SQL).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const TICKERS = (Deno.env.get("PULSEQUANT_TICKERS") ||
  "PETR4,VALE3,ITUB4,MXRF11,HGLG11,IVVB11,HASH11,BOVA11")
  .split(",")
  .map((t) => t.trim().toUpperCase())
  .filter(Boolean);

const RSS_FEEDS = [
  {
    source: "Google News",
    url:
      "https://news.google.com/rss/search?q=Ibovespa%20OR%20B3%20OR%20Copom%20OR%20Selic&hl=pt-BR&gl=BR&ceid=BR:pt-419",
  },
  { source: "InfoMoney", url: "https://www.infomoney.com.br/feed/" },
];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-collector-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function fetchWithTimeout(url: string, ms = 10_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function hashId(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

function stripTags(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
    .slice(0, 500);
}

function parseRssItems(xml: string, source: string) {
  const items: Array<{ id: string; title: string; link: string; source: string; published_at: string | null; summary: string }> = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const block of blocks.slice(0, 10)) {
    const pick = (tag: string) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? stripTags(m[1]) : "";
    };
    const link = pick("link") || pick("guid");
    const title = pick("title");
    if (!link || !title) continue;
    const pubRaw = pick("pubDate") || pick("updated");
    const published = pubRaw ? new Date(pubRaw) : new Date();
    items.push({
      id: hashId(link),
      title,
      link,
      source,
      published_at: Number.isNaN(published.getTime()) ? null : published.toISOString(),
      summary: pick("description"),
    });
  }
  return items;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { ok: false, error: "Use POST." });

  const secret = Deno.env.get("COLLECTOR_SECRET") || "";
  const provided = req.headers.get("x-collector-secret") || "";
  if (!secret || provided !== secret) {
    return json(401, { ok: false, error: "Unauthorized: x-collector-secret inválido ou não configurado." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    return json(500, { ok: false, error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes no ambiente da função." });
  }
  const admin = createClient(supabaseUrl, serviceKey);
  const brapiToken = Deno.env.get("BRAPI_TOKEN") || "";
  const collectedAt = new Date().toISOString();
  const errors: string[] = [];
  let quotesUpserted = 0;
  let newsUpserted = 0;

  // 1. Cotações B3 — 1 ticker por requisição (compatível com o plano gratuito).
  for (const ticker of TICKERS) {
    try {
      const url = new URL(`https://brapi.dev/api/quote/${encodeURIComponent(ticker)}`);
      url.searchParams.set("range", "1d");
      url.searchParams.set("interval", "1d");
      if (brapiToken) url.searchParams.set("token", brapiToken);
      const data = await (await fetchWithTimeout(url.toString())).json();
      const q = data?.results?.[0];
      if (!q?.regularMarketPrice) throw new Error("sem regularMarketPrice");
      const { error } = await admin.from("pulsequant_quotes").upsert(
        {
          ticker,
          name: q.longName || q.shortName || ticker,
          price: Number(q.regularMarketPrice),
          change_day: Number(q.regularMarketChangePercent || 0),
          min_52w: q.fiftyTwoWeekLow ? Number(q.fiftyTwoWeekLow) : null,
          max_52w: q.fiftyTwoWeekHigh ? Number(q.fiftyTwoWeekHigh) : null,
          pl: q.priceEarnings ? Number(q.priceEarnings) : null,
          currency: q.currency === "USD" ? "US$" : "R$",
          source: "Brapi",
          updated_at: collectedAt,
        },
        { onConflict: "ticker" },
      );
      if (error) throw error;
      quotesUpserted++;
    } catch (e) {
      errors.push(`Brapi ${ticker}: ${e instanceof Error ? e.message : String(e)}`);
    }
    // Pequena pausa entre tickers para não tomar 429 em rajada.
    await new Promise((r) => setTimeout(r, 250));
  }

  // 2. Dólar (AwesomeAPI) — quase tempo real, sem token no plano básico.
  try {
    const data = await (await fetchWithTimeout("https://economia.awesomeapi.com.br/json/last/USD-BRL")).json();
    const usd = data?.USDBRL;
    if (!usd?.bid) throw new Error("sem bid");
    const { error } = await admin.from("pulsequant_macro").upsert(
      { key: "USD_BRL", label: "Dólar (USD/BRL)", value: "R$ " + String(usd.bid).replace(".", ","), change_pct: usd.pctChange ? Number(usd.pctChange) : null, source: "AwesomeAPI", updated_at: collectedAt },
      { onConflict: "key" },
    );
    if (error) throw error;
  } catch (e) {
    errors.push(`AwesomeAPI USD-BRL: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 3. Selic (BCB, SGS 432) — muda pouco; o coletor grava o último valor.
  try {
    const data = await (await fetchWithTimeout("https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json")).json();
    const valor = data?.[0]?.valor;
    if (valor === undefined || valor === null) throw new Error("sem valor");
    const { error } = await admin.from("pulsequant_macro").upsert(
      { key: "SELIC", label: "Selic Meta", value: String(valor).replace(".", ",") + "% a.a.", change_pct: null, source: "BCB Oficial", updated_at: collectedAt },
      { onConflict: "key" },
    );
    if (error) throw error;
  } catch (e) {
    errors.push(`BCB Selic: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 4. Notícias por RSS, direto (sem proxy de CORS).
  for (const feed of RSS_FEEDS) {
    try {
      const xml = await (await fetchWithTimeout(feed.url)).text();
      const items = parseRssItems(xml, feed.source);
      for (const item of items) {
        const { error } = await admin.from("pulsequant_news").upsert(item, { onConflict: "id" });
        if (error) throw error;
        newsUpserted++;
      }
    } catch (e) {
      errors.push(`RSS ${feed.source}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return json(200, {
    ok: true,
    collectedAt,
    tickers: TICKERS,
    quotesUpserted,
    newsUpserted,
    errors,
  });
});
