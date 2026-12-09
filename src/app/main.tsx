import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Coach from './Coach';
import Songs from './Songs';
import Account, { Paywall } from './Account';
import { isPremium, PAYWALL, useAccount } from '../lib/account';

// Opened from the Google Play app (Trusted Web Activity). Prices are hidden there until Play billing is set up.
const IN_PLAY = (() => {
  try {
    if (document.referrer.startsWith('android-app://online.guitaracademy.app')) sessionStorage.setItem('ga-play', '1');
    return sessionStorage.getItem('ga-play') === '1';
  } catch {
    return false;
  }
})();
import './songs.css';
import Tuner from './Tuner';
import Today from './Today';
import ChordCheck from './ChordCheck';
import Progress from './Progress';
import SoundCheck from './SoundCheck';
import './coach.css';
import './app.css';

type Tab = 'today' | 'coach' | 'songs' | 'chords' | 'tuner' | 'progress' | 'account';
interface Route {
  tab: Tab;
  arg?: string;
}

function parse(): Route {
  const [t, arg] = location.hash.replace(/^#/, '').split('/');
  const tab = (['today', 'coach', 'songs', 'chords', 'tuner', 'progress', 'account'] as Tab[]).includes(t as Tab) ? (t as Tab) : 'today';
  return { tab, arg: arg ? decodeURIComponent(arg) : undefined };
}

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'today', label: 'Today', icon: 'M4 6h16M4 12h16M4 18h10' },
  { id: 'coach', label: 'Coach', icon: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z' },
  { id: 'songs', label: 'Songs', icon: 'M4 5h16M4 9h16M4 13h16M4 17h16M8 3v18' },
  { id: 'chords', label: 'Chords', icon: 'M6 3v18M10 3v18M14 3v18M18 3v18M4 8h16M4 13h16' },
  { id: 'tuner', label: 'Tuner', icon: 'M12 20a8 8 0 1 0-8-8M12 12l4-4' },
  { id: 'progress', label: 'Progress', icon: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
];

function App() {
  const [route, setRoute] = useState<Route>(parse);
  const [soundCheck, setSoundCheck] = useState(false);
  useEffect(() => {
    const on = () => {
      setRoute(parse());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const acct = useAccount();
  const premium = isPremium(acct);
  const known = acct.ready || !!acct.plan;
  const tab: Tab = route.tab === 'today' && !location.hash && known && !premium ? 'songs' : route.tab;
  const locked = (what: string) => (known ? <Paywall what={what} /> : <p className="blurb">Checking your plan…</p>);

  const view = (() => {
    switch (tab) {
      case 'account':
        if (!PAYWALL) return <Songs key="s" />;
        return <Account key={route.arg ?? 'a'} arg={route.arg} />;
      case 'coach':
        if (!premium) return locked('The Coach');
        return <Coach key={route.arg ?? 'c'} exerciseId={route.arg} />;
      case 'songs':
        return <Songs key={route.arg ?? 's'} songId={route.arg} />;
      case 'chords':
        if (!premium) return locked('Chord check');
        return <ChordCheck key={route.arg ?? 'ch'} initial={route.arg} />;
      case 'tuner':
        return <Tuner />;
      case 'progress':
        return <Progress onSoundCheck={() => setSoundCheck(true)} />;
      default:
        if (!premium) return locked('Your daily Today plan');
        return <Today onSoundCheck={() => setSoundCheck(true)} />;
    }
  })();

  return (
    <>
      <header className="top">
        <div className="wrap">
          <a className="brand" href="./"><i />Guitar Academy</a>
          <nav className="rail top-tabs" aria-label="App sections">
            {TABS.map((t) => (
              <a key={t.id} href={`#${t.id}`} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined}>{t.label}</a>
            ))}
            <a href="program.html" className="prog">Program</a>
            {PAYWALL && <a href="#account" className={`acct ${tab === 'account' ? 'on' : ''}`}>{acct.session ? (premium ? 'Account' : 'Upgrade') : 'Sign in'}</a>}
          </nav>
          <a href="program.html" className="prog-mobile">Program</a>
          {PAYWALL && <a href="#account" className="acct-mobile">{acct.session ? (premium ? 'Account' : 'Upgrade') : 'Sign in'}</a>}
        </div>
      </header>
      <main className="wrap app-main">
        {!PAYWALL && (IN_PLAY
          ? <p className="promo-bar"><b>Everything is unlocked.</b> Every song, lesson and the listening coach is free to use.</p>
          : <p className="promo-bar"><b>First week free.</b> Every song, lesson and the listening coach is unlocked. Then $15/month.</p>)}
        {view}
      </main>
      <footer className="wrap foot">
        Play clean (no distortion) with the phone close to the guitar, or plug into an audio interface. · <a href="privacy.html">Privacy</a>
      </footer>
      <nav className="tabbar" aria-label="App sections">
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d={t.icon} /></svg>
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
      {soundCheck && <SoundCheck onClose={() => setSoundCheck(false)} />}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => undefined));
}
