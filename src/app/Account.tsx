import { useEffect, useState } from 'react';
import { isPremium, openPortal, PRICE, refreshPlan, resetPassword, setNewPassword, signIn, signOut, signUp, startCheckout, TRIAL_DAYS, useAccount } from '../lib/account';

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' }) : '');

export const PERKS = [
  'All 120 songs across Phases 1–5, each placed with its lesson',
  'The listening coach on every song: Follow me, With click, With band',
  'Coach exercises graded note by note, with auto tempo',
  'Chord check, your daily Today plan, and new songs every month',
];

export function Paywall({ what }: { what: string }) {
  const acct = useAccount();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const trial = acct.plan ? acct.plan.trial_available : true;
  const go = async () => {
    if (!acct.session) {
      window.location.hash = 'account/join';
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await startCheckout();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <div className="paywall">
      <p className="kicker">Premium</p>
      <h2>{what} {/s$/.test(what) ? 'are' : 'is'} part of Premium</h2>
      <ul>{PERKS.map((p) => <li key={p}>{p}</li>)}</ul>
      <p className="price"><b>{trial ? `${TRIAL_DAYS} days free` : PRICE}</b>{trial ? `, then ${PRICE}. Cancel anytime before the trial ends and you won't be charged.` : '. Cancel anytime.'}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="actions">
        <button type="button" className="btn red" onClick={go} disabled={busy}>{busy ? 'Opening checkout…' : acct.session ? (trial ? 'Start my free trial' : `Subscribe for ${PRICE}`) : 'Create an account to start'}</button>
        {!acct.session && <a className="btn ghost" href="#account">I already have an account</a>}
      </div>
      <p className="fine">Free forever: Phase 1 songs, the tuner, and your progress.</p>
    </div>
  );
}

export default function Account({ arg }: { arg?: string }) {
  const acct = useAccount();
  const [mode, setMode] = useState<'in' | 'join' | 'forgot'>(arg === 'join' ? 'join' : 'in');
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (arg === 'welcome' && acct.session) {
      // back from Stripe: the subscription can take a moment to appear
      let n = 0;
      const tick = async () => {
        await refreshPlan();
        if (!isPremium({ ...acct, plan: null }) && n++ < 5) window.setTimeout(tick, 2000);
      };
      void tick();
    }
  }, [arg, acct.session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  if (!acct.ready && !acct.session) return <p className="blurb">Loading your account…</p>;

  if (arg === 'reset' && acct.session) {
    return (
      <div className="account">
        <h1>Set a new password</h1>
        <form className="auth" onSubmit={(e) => { e.preventDefault(); void run(async () => { await setNewPassword(pw); setMsg('Password updated.'); window.location.hash = 'account'; }); }}>
          <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          {err && <p className="err" role="alert">{err}</p>}
          <button className="btn red" disabled={busy}>Save password</button>
        </form>
      </div>
    );
  }

  if (!acct.session) {
    return (
      <div className="account">
        <div className="acct-grid">
          <div>
            <p className="kicker">{mode === 'join' ? `Start your ${TRIAL_DAYS}-day free trial` : 'Welcome back'}</p>
            <h1>{mode === 'join' ? 'Create your account' : mode === 'forgot' ? 'Reset your password' : 'Sign in'}</h1>
            <form className="auth" onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                if (mode === 'forgot') { await resetPassword(email); setMsg('Check your email for a link to set a new password.'); return; }
                if (mode === 'join') {
                  const r = await signUp(email, pw);
                  if (r === 'confirm') setMsg('Check your email and tap the link to confirm your account, then come back and sign in.');
                  return;
                }
                await signIn(email, pw);
              });
            }}>
              <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
              {mode !== 'forgot' && <label>Password<input type="password" autoComplete={mode === 'join' ? 'new-password' : 'current-password'} minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></label>}
              {err && <p className="err" role="alert">{err}</p>}
              {msg && <p className="toast" role="status">{msg}</p>}
              <button className="btn red" disabled={busy}>{busy ? 'One moment…' : mode === 'join' ? 'Create account' : mode === 'forgot' ? 'Send reset link' : 'Sign in'}</button>
            </form>
            <p className="switch">
              {mode === 'join' ? <>Have an account? <button type="button" onClick={() => setMode('in')}>Sign in</button></> : <>New here? <button type="button" onClick={() => setMode('join')}>Create an account</button></>}
              {mode === 'in' && <> · <button type="button" onClick={() => setMode('forgot')}>Forgot password?</button></>}
            </p>
          </div>
          <div className="paywall soft">
            <p className="kicker">Premium</p>
            <h2>{TRIAL_DAYS} days free, then {PRICE}</h2>
            <ul>{PERKS.map((p) => <li key={p}>{p}</li>)}</ul>
            <p className="fine">Cancel anytime. Free forever: Phase 1 songs, the tuner, and your progress.</p>
          </div>
        </div>
      </div>
    );
  }

  const p = acct.plan;
  const premium = isPremium(acct);
  return (
    <div className="account">
      <p className="kicker">Your account</p>
      <h1>{acct.session.user.email}</h1>
      {arg === 'welcome' && premium && <p className="toast" role="status">You're in. Everything is unlocked. Head to Songs and pick up where you left off.</p>}
      <div className="plan-card">
        <h2>{(p as { owner?: boolean } | null)?.owner ? 'Owner · full access' : premium ? (p?.status === 'trialing' ? 'Free trial' : 'Premium') : 'Free plan'}</h2>
        <p>
          {(p as { owner?: boolean } | null)?.owner && 'Everything is unlocked on this account, free, always.'}
          {premium && p?.status === 'trialing' && `Your trial ends ${fmt(p.trial_end)}. ${p.cancel_at_period_end ? 'It is set to cancel, so you will not be charged.' : `Then ${PRICE}.`}`}
          {premium && p?.status === 'active' && (p.cancel_at_period_end ? `Canceled. Premium stays on until ${fmt(p.current_period_end)}.` : `${PRICE}, renews ${fmt(p.current_period_end)}.`)}
          {premium && p?.status === 'past_due' && 'Your last payment did not go through. Update your card to keep Premium.'}
          {!premium && 'Phase 1 songs, the tuner and your progress are free. Premium unlocks everything else.'}
        </p>
        {err && <p className="err" role="alert">{err}</p>}
        {acct.error && !p && <p className="err" role="alert">{acct.error}</p>}
        <div className="actions">
          {(p as { owner?: boolean } | null)?.owner ? null : premium ? (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => run(openPortal)}>Manage or cancel subscription</button>
          ) : (
            <button type="button" className="btn red" disabled={busy} onClick={() => run(startCheckout)}>{busy ? 'Opening checkout…' : p?.trial_available === false ? `Subscribe for ${PRICE}` : `Start my ${TRIAL_DAYS}-day free trial`}</button>
          )}
          <button type="button" className="btn ghost" onClick={() => run(signOut)}>Sign out</button>
        </div>
      </div>
      {!premium && <ul className="perks">{PERKS.map((x) => <li key={x}>{x}</li>)}</ul>}
    </div>
  );
}
