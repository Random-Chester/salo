import { useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import type { Business, HolidayKind, State } from '../lib/types.ts';
import { Btn, Chip, Header, Toggle, go, useApp } from '../ui.tsx';

export default function Settings() {
  const { state, applyState, toast, signOut } = useApp();
  const business = state.business;

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');

  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayKind, setHolidayKind] = useState<HolidayKind>('special');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHolidays, setShowHolidays] = useState(false);
  /** null = closed, 5…1 = seconds left, 0 = ready to delete. One value, one run of the timer. */
  const [deleteWait, setDeleteWait] = useState<number | null>(null);

  /** Busy flag, error line and done toast in one place, as on the staff screen. */
  const run = async (action: () => Promise<State | { state: State }>, done?: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      const res = await action();
      applyState('state' in res ? res.state : res);
      if (done) toast(done);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = (body: Partial<Business>) => run(() => api.saveSettings(body));

  const addHoliday = async () => {
    const name = holidayName.trim();
    if (!holidayDate || !name) return setError(t('common.error'));
    await run(async () => {
      const res = await api.addHoliday({ date: holidayDate, name, kind: holidayKind });
      setHolidayDate('');
      setHolidayName('');
      return res;
    }, t('set.holidayAdded', { name }));
  };

  const removeHoliday = (date: string) => run(() => api.deleteHoliday(date), t('common.deleted'));

  const reset = async () => {
    if (!window.confirm(t('set.resetConfirm'))) return;
    if (await run(() => api.reset(), t('common.saved'))) go('/');
  };

  const switchTo = async (id: string) => {
    if (await run(() => api.switchBusiness(id))) go('/');
  };

  /** Not `run`: this one has no board state to apply, only a fresh session cookie. */
  const changePassword = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      toast(t('set.changed'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!deleteWait) return;
    const timer = window.setTimeout(() => setDeleteWait((n) => (n ? n - 1 : n)), 1000);
    return () => window.clearTimeout(timer);
  }, [deleteWait]);

  const removeBusiness = async () => {
    if (!business || deleteWait !== 0) return;
    if (await run(() => api.deleteBusiness(business.id), t('common.deleted'))) go('/');
  };

  if (!business) {
    return (
      <div className="stack">
        <Header title={t('set.title')} />
        <div className="warn-box">{t('shift.needBusiness')}</div>
        <Btn onClick={() => go('/setup')}>{t('home.setupFirst')}</Btn>
      </div>
    );
  }

  const year = String(new Date().getFullYear());
  const thisYear = state.holidays.filter((h) => h.date.startsWith(year));

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Header title={t('set.title')} />

      <div className="card stack-sm">
        <div className="row-between">
          <span className="h3">{t('set.business')}</span>
          <span className="row" style={{ gap: 6 }}>
            <button className="btn btn-quiet" onClick={() => go('/setup/new')}>
              + {t('biz.new')}
            </button>
            <button className="btn btn-quiet" onClick={() => go('/setup')}>
              {t('common.edit')} →
            </button>
          </span>
        </div>
        <span className="sub">{business.name}</span>
        <div className="wrap">
          <Chip>{t(`setup.type.${business.type}`)}</Chip>
          <Chip>{business.headcount} people</Chip>
          <Chip>{business.region}</Chip>
          <Chip>
            {t('setup.cutoff')} {business.cutoffDays}
          </Chip>
        </div>
      </div>

      {state.businesses.length > 1 && (
        <div className="card stack-sm">
          <span className="h3">{t('set.otherBusinesses')}</span>
          {state.businesses
            .filter((b) => b.id !== business.id)
            .map((b) => (
              <div className="row-between" key={b.id}>
                <span className="sub">{b.name}</span>
                <button className="btn btn-quiet" onClick={() => void switchTo(b.id)} disabled={busy}>
                  {t('biz.switchTo')}
                </button>
              </div>
            ))}
        </div>
      )}

      <div className="card stack-sm">
        <span className="h3">{t('set.honor')}</span>
        <Toggle
          checked={business.honorExemptPremiums}
          onChange={(value) => void patch({ honorExemptPremiums: value })}
          label={t('set.honor')}
          note={t('set.honorNote')}
        />
        <span className="tiny">{t('gate.explainer')}</span>
      </div>

      <div className="card stack-sm">
        <div className="row-between">
          <span className="h3">
            {t('set.holidays')} {year}
          </span>
          <button className="btn btn-quiet" onClick={() => setShowHolidays(!showHolidays)}>
            {showHolidays ? t('common.close') : `${t('common.all')} (${state.holidays.length})`}
          </button>
        </div>
        {thisYear.length === 0 && <span className="tiny">{t('set.holidayNone', { year })}</span>}
        <div className="list" style={{ display: showHolidays ? 'flex' : 'none', maxHeight: 320, overflowY: 'auto' }}>
          {state.holidays.map((holiday) => (
            <div className="row-between" key={`${holiday.date}-${holiday.name}`} style={{ padding: '5px 0' }}>
              <span>
                <span style={{ fontSize: 13, fontWeight: 650, display: 'block' }}>{holiday.name}</span>
                <span className="tiny">{holiday.date}</span>
              </span>
              <span className="row" style={{ gap: 6 }}>
                <Chip tone={holiday.kind === 'regular' ? 'warn' : 'default'}>
                  {t(`set.kind.${holiday.kind}`)}
                </Chip>
                <button className="btn btn-quiet" onClick={() => void removeHoliday(holiday.date)} disabled={busy} aria-label={t('common.delete')}>
                  ✕
                </button>
              </span>
            </div>
          ))}
        </div>

        <div className="divider" />
        <span className="label">{t('set.holidayAdd')}</span>
        <div className="two-col">
          <input className="input" type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} />
          <select className="select" value={holidayKind} onChange={(e) => setHolidayKind(e.target.value as HolidayKind)}>
            <option value="special">{t('set.kind.special')}</option>
            <option value="regular">{t('set.kind.regular')}</option>
            <option value="double_special">{t('set.kind.double_special')}</option>
            <option value="double_regular">{t('set.kind.double_regular')}</option>
          </select>
        </div>
        <input className="input" value={holidayName} onChange={(e) => setHolidayName(e.target.value)} placeholder={t('set.holidayName')} />
        <Btn variant="soft" onClick={() => void addHoliday()} disabled={busy}>
          {t('common.add')}
        </Btn>
      </div>

      <div className="card stack-sm">
        <span className="h3">{t('set.rules')}</span>
        <span className="sub mono">{state.rulesVersion}</span>
        <span className="tiny">{t('set.disclaimer')}</span>
      </div>

      {error && <div className="error-text">{error}</div>}

      <div className="card stack-sm">
        <span className="h3">{t('set.owner')}</span>
        <span className="tiny">{t('set.ownerNote')}</span>
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          value={currentPw}
          onChange={(e) => setCurrentPw(e.target.value)}
          placeholder={t('set.current')}
        />
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          placeholder={t('set.newPassword')}
        />
        <Btn variant="soft" onClick={() => void changePassword()} disabled={busy || !currentPw || !newPw}>
          {t('set.change')}
        </Btn>
        <div className="divider" />
        <Btn variant="ghost" onClick={signOut}>
          {t('set.signOut')}
        </Btn>
      </div>

      <div className="card stack-sm">
        <span className="h3">{t('set.danger')}</span>
        <Btn variant="ghost" onClick={() => void reset()} disabled={busy}>
          {t('set.reset')}
        </Btn>
        {deleteWait === null ? (
          <Btn variant="danger" onClick={() => setDeleteWait(5)}>
            {t('biz.delete')}
          </Btn>
        ) : (
          <div className="danger-confirm stack-sm">
            <span className="tiny">{t('biz.deleteConfirm', { name: business.name })}</span>
            <div className="row">
              <Btn variant="danger" onClick={() => void removeBusiness()} disabled={deleteWait > 0 || busy}>
                {deleteWait > 0 ? t('biz.deleteWait', { n: deleteWait }) : t('biz.deleteNow')}
              </Btn>
              <Btn variant="ghost" onClick={() => setDeleteWait(null)}>
                {t('common.cancel')}
              </Btn>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
