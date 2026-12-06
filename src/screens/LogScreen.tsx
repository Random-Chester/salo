import { useState } from 'react';
import { api, errorText } from '../lib/api.ts';
import { fmtDateShort, hoursLabel, peso, timeRange } from '../lib/format.ts';
import { oldLogs } from '../lib/logs.ts';
import { t } from '../lib/i18n.ts';
import { Chip, Header, StatusPill, go, useApp } from '../ui.tsx';

export default function LogScreen() {
  const { state, applyState, toast } = useApp();
  const { stats, shifts, staff } = state;
  const covered = stats.covered;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<30 | 60 | null>(null);

  // The server's own rule, so the preview can name exactly what is about to go.
  const doomed = pending ? oldLogs(shifts, pending) : [];
  const doomedDates = [...new Set(doomed.map((s) => s.date))].sort();

  const ask = (days: 30 | 60) => {
    setError(null);
    if (!oldLogs(shifts, days).length) {
      toast(t('log.clearedNone'));
      return;
    }
    setPending(days);
  };

  const prune = async (days: 30 | 60) => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.deleteOldLogs(days);
      applyState(res.state);
      toast(res.removed ? t('log.cleared', { n: res.removed }) : t('log.clearedNone'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      setPending(null);
    }
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Header title={t('log.title')} sub={t('log.week')} />

      <div className="stat-grid">
        <div className="stat">
          <div className="value">{covered}</div>
          <div className="key">{t('log.covered')}</div>
        </div>
        <div className="stat">
          <div className="value">{stats.medianFillMinutes != null ? `${Math.round(stats.medianFillMinutes)}m` : '—'}</div>
          <div className="key">{t('log.median')}</div>
        </div>
        <div className="stat">
          <div className="value">{peso(stats.totalCostCentavos)}</div>
          <div className="key">{t('log.cost')}</div>
        </div>
      </div>

      {stats.unfilled > 0 && <div className="warn-box">{t('log.unfilled', { n: stats.unfilled })}</div>}

      <div className="card stack-sm">
        <span className="h3">{t('log.fairness')}</span>
        {stats.fairness ? (
          <p className="sub">
            {t('log.fairnessLine', {
              name: stats.fairness.name,
              role: stats.fairness.role,
              count: stats.fairness.count,
              total: stats.fairness.total,
            })}
          </p>
        ) : (
          <p className="sub">{t('log.fairnessNone')}</p>
        )}
        <span className="tiny">{t('staff.inviteNote')}</span>
      </div>

      <a className="btn btn-ghost btn-block" href="/api/export.csv" download>
        ⬇ {t('log.export')}
      </a>

      <div className="card stack-sm">
        <span className="h3">{t('log.clear')}</span>
        <span className="tiny">{t('log.clearHint')}</span>
        {pending ? (
          <div className="warn-box stack-sm">
            <span>{t('log.clearPreview', { n: doomed.length })}</span>
            <span className="tiny">{doomedDates.map(fmtDateShort).join(' · ')}</span>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-ghost btn-half" onClick={() => setPending(null)} disabled={busy}>
                {t('common.cancel')}
              </button>
              <button className="btn btn-danger btn-half" onClick={() => void prune(pending)} disabled={busy}>
                {busy ? t('common.loading') : t('common.delete')}
              </button>
            </div>
          </div>
        ) : (
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-ghost btn-half" onClick={() => ask(30)} disabled={busy}>
              {t('log.clear30')}
            </button>
            <button className="btn btn-ghost btn-half" onClick={() => ask(60)} disabled={busy}>
              {t('log.clear60')}
            </button>
          </div>
        )}
        {error && <div className="error-text">{error}</div>}
      </div>

      <div className="section-title">
        <span className="h3">{t('log.recent')}</span>
        <span className="tiny">{shifts.length}</span>
      </div>

      {shifts.length === 0 ? (
        <div className="note-box">{t('log.none')}</div>
      ) : (
        <div className="list">
          {shifts.map((shift) => {
            const names = shift.filledNames ?? [];
            const fillerName =
              names.length > 1
                ? names.join(', ')
                : (shift.filledBy ? staff.find((s) => s.id === shift.filledBy)?.name : null) ?? names[0];
            return (
              <button key={shift.id} className="list-row" onClick={() => go(`/shift/${shift.id}`)}>
                <span className="day-dot">
                  {fmtDateShort(shift.date).split(' ')[0]}
                  <br />
                  {fmtDateShort(shift.date).split(' ')[1]}
                </span>
                <span className="grow">
                  <span className="name" style={{ display: 'block' }}>
                    {shift.role} · {timeRange(shift.start, shift.end)}
                  </span>
                  <span className="meta" style={{ display: 'block' }}>
                    {hoursLabel(shift.breakdown?.hours ?? 8)} · {peso(shift.costCentavos)}
                    {fillerName ? ` · ${fillerName}` : ''}
                  </span>
                </span>
                <span className="stack-sm" style={{ alignItems: 'flex-end', gap: 4 }}>
                  <StatusPill status={shift.status} />
                  {shift.status === 'confirmed' && <Chip tone="good">✓</Chip>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
