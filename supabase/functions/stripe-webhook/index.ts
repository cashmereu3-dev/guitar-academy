// Keeps subscriptions in sync when Stripe changes them (renewals, cancellations, failed payments).
// The event is re-fetched from Stripe by id, so only genuine Stripe events are applied.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const STRIPE_KEY = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
const iso = (s?: number | null) => (s ? new Date(s * 1000).toISOString() : null);

async function stripe(path: string) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, { headers: { Authorization: `Bearer ${STRIPE_KEY}` } });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? `Stripe error ${r.status}`);
  return j;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !STRIPE_KEY) return new Response('ignored', { status: 200 });
  try {
    const posted = await req.json();
    if (typeof posted?.id !== 'string' || !posted.id.startsWith('evt_')) return new Response('bad event', { status: 400 });
    const event = await stripe(`events/${posted.id}`);
    if (!String(event.type).startsWith('customer.subscription.')) return new Response('ok');
    const s = event.data.object;
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    await admin.from('subscriptions').update({
      stripe_subscription_id: s.id,
      status: s.status,
      trial_end: iso(s.trial_end),
      current_period_end: iso(s.items?.data?.[0]?.current_period_end ?? s.current_period_end),
      cancel_at_period_end: !!s.cancel_at_period_end,
      ...(s.trial_start ? { trial_used: true } : {}),
      updated_at: new Date().toISOString(),
    }).eq('stripe_customer_id', s.customer);
    return new Response('ok');
  } catch (e) {
    return new Response(e instanceof Error ? e.message : 'error', { status: 500 });
  }
});
