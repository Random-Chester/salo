import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './lib/api.ts';
import type { AuthStatus, State } from './lib/types.ts';
import { t } from './lib/i18n.ts';
import { VERSION } from './lib/version.ts';
import { AppCtx, go, Logo, Toast, useRoute } from './ui.tsx';
import Home from './screens/Home.tsx';
import Setup from './screens/Setup.tsx';
import StaffScreen from './screens/StaffScreen.tsx';
import NewShift from './screens/NewShift.tsx';
import ShiftScreen from './screens/ShiftScreen.tsx';
import StaffView from './screens/StaffView.tsx';
import GroupView from './screens/GroupView.tsx';
import LogScreen from './screens/LogScreen.tsx';
import Settings from './screens/Settings.tsx';
import Login from './screens/Login.tsx';

/** The one waiting/API-down screen, shown before the auth status is known and while the board loads. */
function Boot({ error }: { error: string | null }) {
  return (
    <div className="boot">
      {error ? (
        <>
          <Logo size={44} />
          <div>
            <strong>Salo</strong>
            <p style={{ marginTop: 8 }}>{error}</p>
            <p className="tiny" style={{ marginTop: 8 }}>Make sure the API is running (npm run dev).</p>
          </div>
        </>
      ) : (
        <>
          <div className="spin" />
          <span>{t('common.loading')}</span>
        </>
      )}
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<State | null>(null);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const route = useRoute();
  const segments = useMemo(() => route.split('/').filter(Boolean), [route]);

  const reload = useCallback(async () => {
    try {
      const next = await api.state();
      setState(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    }
  }, []);

  // Staff and group links are public pages: they never need the owner's session.
  const answerLink = segments[0] === 's' || segments[0] === 'g';

  useEffect(() => {
    if (answerLink) return;
    let live = true;
    void (async () => {
      try {
        const status = await api.auth();
        if (!live) return;
        setAuth(status);
        if (status.signedIn) await reload();
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : t('common.error'));
      }
    })();
    return () => {
      live = false;
    };
  }, [answerLink, reload]);

  // Fire-and-forget for the button that calls it: the local state changes whether or not the
  // request lands, because this tab stops being the owner either way.
  const signOut = useCallback((): void => {
    void (async () => {
      try {
        await api.logout();
      } catch {
        // Whatever the server said, this tab is done being the owner.
      }
      setState(null);
      // A board you were signed in to has a password, so the next screen is sign-in, not setup.
      setAuth({ configured: true, signedIn: false });
      go('/');
    })();
  }, []);

  const toast = useCallback((message: string) => {
    setToastMsg(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2600);
  }, []);

  const switchTo = useCallback(
    async (id: string) => {
      try {
        setState(await api.switchBusiness(id));
      } catch (err) {
        toast(err instanceof Error ? err.message : t('common.error'));
      }
    },
    [toast]
  );

  // Staff and group links render on their own — no owner state, no bottom nav.
  if (segments[0] === 's' && segments[1]) {
    return (
      <>
        <StaffView token={segments[1]} />
        <Toast message={toastMsg} />
      </>
    );
  }
  if (segments[0] === 'g' && segments[1]) {
    return (
      <>
        <GroupView token={segments[1]} />
        <Toast message={toastMsg} />
      </>
    );
  }

  if (!auth) return <Boot error={error} />;

  if (!auth.signedIn) {
    return (
      <Login
        configured={auth.configured}
        onSignedIn={(next) => {
          setState(next);
          // Signing in or creating the password means one exists from now on.
          setAuth({ configured: true, signedIn: true });
        }}
      />
    );
  }

  if (!state) return <Boot error={error} />;

  const screen = (() => {
    if (segments[0] === 'setup') return <Setup create={segments[1] === 'new'} />;
    if (segments[0] === 'staff') return <StaffScreen />;
    if (segments[0] === 'new-shift') return <NewShift />;
    if (segments[0] === 'shift' && segments[1]) return <ShiftScreen key={segments[1]} shiftId={segments[1]} />;
    if (segments[0] === 'log') return <LogScreen />;
    if (segments[0] === 'settings') return <Settings />;
    return <Home />;
  })();

  const active = segments[0] ?? '';

  return (
    <AppCtx.Provider
      value={{
        state,
        applyState: (next) => setState(next),
        reload,
        toast,
        signOut,
      }}
    >
      <div className="app">
        <div className="topbar">
          <div className="brand">
            <span className="brand-mark">
              <Logo />
            </span>
            <span>
              <span className="brand-name">Salo</span>
              <span className="brand-sub" style={{ display: 'block' }}>
                {t('app.tagline')}
              </span>
            </span>
          </div>
          <div className="topbar-right">
            {state.businesses.length > 0 && (
              <select
                className="select biz-switch"
                aria-label={t('biz.switch')}
                value={state.business?.id ?? state.businesses[0].id}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === '__new__') go('/setup/new');
                  else void switchTo(value);
                }}
              >
                {state.businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
                <option value="__new__">+ {t('biz.new')}</option>
              </select>
            )}
            <span className="build-mark">{t('app.build', { v: VERSION })}</span>
          </div>
        </div>

        {screen}
      </div>

      <nav className="bottomnav">
        <div className="bottomnav-inner">
          {[
            { key: '', icon: '🏠', label: t('nav.home') },
            { key: 'staff', icon: '👥', label: t('nav.staff') },
            { key: 'log', icon: '📋', label: t('nav.log') },
            { key: 'settings', icon: '⚙️', label: t('nav.settings') },
          ].map((item) => (
            <button key={item.key} className={`nav-item${active === item.key ? ' on' : ''}`} onClick={() => go(`/${item.key}`)}>
              <span className="ico">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      <Toast message={toastMsg} />
    </AppCtx.Provider>
  );
}
