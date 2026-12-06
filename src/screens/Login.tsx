import { useState, type FormEvent } from 'react';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type { State } from '../lib/types.ts';
import { Btn, Field, Logo } from '../ui.tsx';

/**
 * One screen, two jobs: create the owner password on a fresh board, sign in after that.
 * Staff and group links never reach this screen.
 */
export default function Login({
  configured,
  onSignedIn,
}: {
  configured: boolean;
  onSignedIn: (state: State) => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!configured && password !== confirm) return setError(t('login.mismatch'));
    if (!configured && password.length < 8) return setError(t('login.tooShort'));

    setBusy(true);
    setError(null);
    try {
      const res = configured ? await api.login(password) : await api.setupOwner(password);
      onSignedIn(res.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
      setBusy(false);
    }
  };

  return (
    <div className="boot">
      <form
        className="card stack"
        style={{ width: 'min(360px, 100%)', textAlign: 'left' }}
        onSubmit={(event) => void submit(event)}
      >
        <div className="row" style={{ gap: 10 }}>
          <Logo size={34} />
          <div>
            <strong style={{ fontSize: 16 }}>{configured ? t('login.title') : t('login.setupTitle')}</strong>
            <div className="tiny" style={{ marginTop: 4 }}>
              {configured ? t('login.sub') : t('login.setupSub')}
            </div>
          </div>
        </div>

        <Field label={t('login.password')}>
          <input
            className="input"
            type="password"
            autoFocus
            autoComplete={configured ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>

        {!configured && (
          <Field label={t('login.confirm')} hint={t('login.tooShort')}>
            <input
              className="input"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
        )}

        {error && <span className="error-text">{error}</span>}

        <Btn type="submit" variant="primary" size="lg" block disabled={busy || !password}>
          {busy ? t('common.loading') : configured ? t('login.signIn') : t('login.create')}
        </Btn>
      </form>
    </div>
  );
}
