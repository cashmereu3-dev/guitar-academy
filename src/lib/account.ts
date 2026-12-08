import { createClient, type Session } from '@supabase/supabase-js';
import { useEffect, useState } from 'react';

// Public project URL and publishable key (safe to ship in the browser; data is protected by row-level security).
const URL = 'https://vgnoqvqwehmuisvdfqsy.supabase.co';
const KEY = 'sb_publishable_vTou7mK5Lisw-hnt3Sy3iQ_lfhBfMqK';
export const supabase = createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/** Paywall switch. Off: everything is free and no sign-in is shown. Turn on when Stripe is ready. */
export const PAYWALL = false;

export const PRICE = '$15/month';
export const TRIAL_DAYS = 3;

export interface Plan {
  configured: boolean;
  premium: boolean;
  status: string;
  trial_end: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_available: boolean;
}

interface State {
  ready: boolean;
  session: Session | null;
  plan: Plan | null;
  error: string | null;
}

const CACHE = 'ga-plan-v1';
let state: State = { ready: false, session: null, plan: readCache(), error: null };
const subs = new Set<(s: State) => void>();
const set = (p: Partial<State>) => {
  state = { ...state, ...p };
  subs.forEach((f) => f(state));
};

function readCache(): Plan | null {
  try {
    const raw = localStorage.getItem(CACHE);
    return raw ? (JSON.parse(raw) as Plan) : null;
  } catch {
    return null;
  }
}
function writeCache(p: Plan | null) {
  try {
    if (p) localStorage.setItem(CACHE, JSON.stringify(p));
    else localStorage.removeItem(CACHE);
  } catch {
    /* storage blocked */
  }
}

async function call(action: 'status' | 'checkout' | 'portal'): Promise<Plan & { url?: string | null; error?: string; message?: string }> {
  const { data, error } = await supabase.functions.invoke('billing', { body: { action } });
  if (error) {
    let msg = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      const j = ctx ? await ctx.json() : null;
      if (j?.error) msg = j.error;
    } catch {
      /* keep generic message */
    }
    throw new Error(msg);
  }
  return data;
}

export async function refreshPlan(): Promise<void> {
  if (!state.session) {
    set({ plan: null });
    writeCache(null);
    return;
  }
  try {
    const p = await call('status');
    set({ plan: p, error: null });
    writeCache(p);
  } catch (e) {
    // offline: keep the cached plan
    set({ error: e instanceof Error ? e.message : String(e) });
  }
}

let started = false;
function init() {
  if (started) return;
  if (!PAYWALL) {
    started = true;
    set({ ready: true });
    return;
  }
  started = true;
  void supabase.auth.getSession().then(async ({ data }) => {
    set({ session: data.session });
    await refreshPlan();
    set({ ready: true });
  });
  supabase.auth.onAuthStateChange((ev, session) => {
    const changed = session?.user.id !== state.session?.user.id;
    set({ session });
    if (ev === 'SIGNED_OUT') {
      set({ plan: null });
      writeCache(null);
    } else if (changed) void refreshPlan();
  });
}

export function useAccount(): State {
  init();
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    setS(state);
    return () => {
      subs.delete(setS);
    };
  }, []);
  return s;
}

export const isPremium = (s: State) => !PAYWALL || (!!s.plan?.premium && !!s.session);

export async function startCheckout(): Promise<void> {
  const r = await call('checkout');
  if (r.url) window.location.href = r.url;
  else await refreshPlan();
}

export async function openPortal(): Promise<void> {
  const r = await call('portal');
  if (r.url) window.location.href = r.url;
}

export async function signUp(email: string, password: string): Promise<'signed-in' | 'confirm'> {
  const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: 'https://guitaracademy.online/app.html#account' } });
  if (error) throw error;
  return data.session ? 'signed-in' : 'confirm';
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function resetPassword(email: string): Promise<void> {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: 'https://guitaracademy.online/app.html#account/reset' });
  if (error) throw error;
}

export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}
