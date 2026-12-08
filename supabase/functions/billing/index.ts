// Guitar Academy billing: status (with Stripe sync), checkout (3-day trial, then $15/month), portal.
// Needs one secret: STRIPE_SECRET_KEY. The price is looked up by its lookup key, so no price id is hardcoded.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const LOOKUP_KEY = 'ga_premium_monthly';
const TRIAL_DAYS = 3;
const SITE = 'https://guitaracademy.online';
const ALLOWED = [SITE, 'https://www.guitaracademy.online', 'http://localhost:5173', 'http://localhost:4173'];

const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && ALLOWED.includes(origin) ? origin : SITE,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
});

const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';

async function stripe(path: string, method = 'GET', body?: Record<string, string>) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${STRIPE_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body ? new URLSearchParams(body).toString() : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? `Stripe error ${r.status}`);
  return j;
}

const PREMIUM = new Set(['trialing', 'active', 'past_due']);
// Owner accounts: always Premium, never charged.
const OWNERS = new Set(['jvnashley@gmail.com', 'jevonashley2u@gmail.com', 'cashmere2u@icloud.com', 'cashmereu3@icloud.com']);
const iso = (s?: number | null) => (s ? new Date(s * 1000).toISOString() : null);

// deno-lint-ignore no-explicit-any
function pickSub(list: any[]) {
  const rank = (s: { status: string }) => (s.status === 'active' ? 3 : s.status === 'trialing' ? 2 : s.status === 'past_due' ? 1 : 0);
  return [...list].sort((a, b) => rank(b) - rank(a) || b.created - a.created)[0] ?? null;
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin');
  const h = { ...cors(origin), 'Content-Type': 'application/json' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: h });

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const jwt = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
    const { data: u, error: ue } = await admin.auth.getUser(jwt);
    if (ue || !u.user) return reply({ error: 'Please sign in again.' }, 401);
    const user = u.user;
    const { action } = await req.json().catch(() => ({ action: 'status' }));

    let { data: row } = await admin.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle();
    if (!row) {
      const ins = await admin.from('subscriptions').insert({ user_id: user.id, email: user.email }).select('*').single();
      row = ins.data;
    }
    const owner = OWNERS.has((user.email ?? '').toLowerCase());
    const view = () => ({
      configured: !!STRIPE_KEY,
      owner,
      premium: owner || PREMIUM.has(row.status) && (!row.current_period_end || new Date(row.current_period_end) > new Date(Date.now() - 3 * 864e5)),
      status: row.status,
      trial_end: row.trial_end,
      current_period_end: row.current_period_end,
      cancel_at_period_end: row.cancel_at_period_end,
      trial_available: !row.trial_used,
    });

    if (!STRIPE_KEY || owner) return reply(view());

    const sync = async () => {
      if (!row.stripe_customer_id) return;
      const subs = await stripe(`subscriptions?customer=${row.stripe_customer_id}&status=all&limit=10`);
      const s = pickSub(subs.data);
      const patch = s
        ? {
            stripe_subscription_id: s.id,
            status: s.status,
            trial_end: iso(s.trial_end),
            current_period_end: iso(s.items?.data?.[0]?.current_period_end ?? s.current_period_end),
            cancel_at_period_end: !!s.cancel_at_period_end,
            trial_used: row.trial_used || !!s.trial_start,
            updated_at: new Date().toISOString(),
          }
        : { status: 'none', updated_at: new Date().toISOString() };
      const up = await admin.from('subscriptions').update(patch).eq('user_id', user.id).select('*').single();
      row = up.data;
    };

    if (action === 'status') {
      await sync();
      return reply(view());
    }

    if (action === 'checkout') {
      await sync();
      if (PREMIUM.has(row.status)) return reply({ ...view(), url: null, message: 'You already have Premium.' });
      if (!row.stripe_customer_id) {
        const c = await stripe('customers', 'POST', { email: user.email ?? '', 'metadata[user_id]': user.id });
        const up = await admin.from('subscriptions').update({ stripe_customer_id: c.id }).eq('user_id', user.id).select('*').single();
        row = up.data;
      }
      const prices = await stripe(`prices?lookup_keys[]=${LOOKUP_KEY}&active=true&limit=1`);
      const price = prices.data?.[0];
      if (!price) return reply({ error: 'The Premium plan is not set up in Stripe yet.' }, 500);
      const body: Record<string, string> = {
        mode: 'subscription',
        customer: row.stripe_customer_id,
        client_reference_id: user.id,
        'line_items[0][price]': price.id,
        'line_items[0][quantity]': '1',
        'subscription_data[metadata][user_id]': user.id,
        allow_promotion_codes: 'true',
        success_url: `${SITE}/app.html#account/welcome`,
        cancel_url: `${SITE}/app.html#account`,
      };
      if (!row.trial_used) body['subscription_data[trial_period_days]'] = String(TRIAL_DAYS);
      const session = await stripe('checkout/sessions', 'POST', body);
      return reply({ url: session.url });
    }

    if (action === 'portal') {
      if (!row.stripe_customer_id) return reply({ error: 'No subscription yet.' }, 400);
      const p = await stripe('billing_portal/sessions', 'POST', { customer: row.stripe_customer_id, return_url: `${SITE}/app.html#account` });
      return reply({ url: p.url });
    }

    return reply({ error: 'Unknown action' }, 400);
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
