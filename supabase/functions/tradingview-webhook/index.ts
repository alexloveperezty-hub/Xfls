// Bullcrest Trade: TradingView webhook receiver.
//
// TradingView posts the alert message to this URL. It can't send custom headers,
// so the shared secret travels inside the JSON body ("secret": "..."). The secret
// is checked here, stripped, and the rest goes to public.signal_ingest(), which
// validates it, writes the signal and logs the alert in public.signal_events.
//
// Deploy WITHOUT JWT verification (TradingView has no Supabase token):
//   supabase functions deploy tradingview-webhook --no-verify-jwt
// Set the secret first (any long random string; paste the same one into the alert):
//   supabase secrets set TV_WEBHOOK_SECRET=...
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

const MAX_BODY = 8 * 1024;   // TradingView alert messages are small; refuse anything bigger

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// Compare digests so the check takes the same time whatever the input.
async function sameSecret(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(given)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { ok: false, error: "POST only." });

  const expected = (Deno.env.get("TV_WEBHOOK_SECRET") ?? "").trim();
  if (expected.length < 24) {
    // Say which problem it is, never the value itself.
    const why = expected ? "TV_WEBHOOK_SECRET is shorter than 24 characters" : "TV_WEBHOOK_SECRET is not set for Edge Functions";
    console.error(why);
    return json(503, { ok: false, error: `Webhook is not configured: ${why}.` });
  }

  // TradingView sends application/json when the message is valid JSON, text/plain otherwise.
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(413, { ok: false, error: "Alert message is too large." });

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    payload = parsed;
  } catch {
    return json(400, { ok: false, error: "The alert message must be a JSON object. Check for a missing comma or quote." });
  }

  const secret = typeof payload.secret === "string" ? payload.secret : "";
  if (!(await sameSecret(secret, expected))) return json(401, { ok: false, error: "Wrong or missing secret." });
  delete payload.secret;   // never stored

  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const res = await fetch(`${url}/rest/v1/rpc/signal_ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: key, authorization: `Bearer ${key}` },
    body: JSON.stringify({ p: payload }),
  });
  if (!res.ok) {
    console.error("signal_ingest failed", res.status, await res.text());
    return json(502, { ok: false, error: "Could not save the signal. Try again shortly." });
  }

  const result = await res.json();   // { ok, signal_id, status, symbol } or { ok: false, error }
  if (!result.ok) console.warn("alert rejected:", result.error, JSON.stringify(payload).slice(0, 500));
  return json(result.ok ? 200 : 422, result);
});
