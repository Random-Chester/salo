import { useState } from 'react';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDateShort, hoursLabel, timeRange } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { Shift } from '../lib/types.ts';
import { go, StatusPill, useApp } from '../ui.tsx';

export default function Home() {
  const { state, applyState, toast } = useApp();
  const { business, staff, stats, shifts } = state;
  /** The row whose delete is in flight, so a second click cannot fire it twice. */
  const [deleting, setDeleting] = useState<string | null>(null);

  const remove = async (shift: Shift) => {
    const question = t(shift.status === 'closed' ? 'shift.deleteConfirmClosed' : 'shift.deleteConfirm', {
      role: shift.role,
      date: fmtDate(shift.date),
    });
    if (!window.confirm(question)) return;
    setDeleting(shift.id);
    try {
      applyState((await api.deleteShift(shift.id)).state);
      toast(t('common.deleted'));
    } catch (err) {
      toast(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setDeleting(null);
    }
  };

  if (!business) {
    return (
      <div className="stack">
        <h1 className="h1">{t('app.tagline')}</h1>
        <p className="sub">{t('home.setupFirstSub')}</p>
        <button className="cta-card" onClick={() => go('/setup')}>
          <div className="row-between">
            <span>
              <div className="cta-title">{t('home.setupFirst')}</div>
              <div className="cta-sub">{t('setup.sub')}</div>
            </span>
            <span className="arrow">→</span>
          </div>
        </button>
      </div>
    );
  }

  const recent = shifts.slice(0, 6);

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div>
        <h1 className="h1">{t('app.tagline')}</h1>
        <p className="sub" style={{ marginTop: 4 }}>
          {t('home.staffCount', { n: staff.filter((s) => s.active).length })} · {business.name}
        </p>
      </div>

      <button className="cta-card" onClick={() => go('/new-shift')}>
        <div className="row-between">
          <span>
            <div className="cta-title">{t('home.newShift')}</div>
            <div className="cta-sub">{t('home.newShiftSub')}</div>
          </span>
          <span className="arrow">→</span>
        </div>
      </button>

      <div className="card">
        <div className="row-between" style={{ marginBottom: 10 }}>
          <span className="h3">{t('home.weekCovered', { n: stats.covered })}</span>
          {stats.medianFillMinutes != null && (
            <span className="chip chip-good">
              {t('home.median', { n: `${Math.round(stats.medianFillMinutes)} ${t('common.minutes')}` })}
            </span>
          )}
        </div>
      </div>

      <div className="section-title">
        <span className="h3">{t('home.recent')}</span>
        <button className="btn btn-quiet" onClick={() => go('/log')}>
          {t('nav.log')}
        </button>
      </div>

      {recent.length === 0 ? (
        <div className="note-box">{t('home.noShifts')}</div>
      ) : (
        <div className="list">
          {recent.map((shift) => {
            const names = shift.filledNames ?? [];
            const fillerName =
              names.length > 1
                ? names.join(', ')
                : (shift.filledBy ? staff.find((s) => s.id === shift.filledBy)?.name : null) ?? names[0];
            return (
              <div className="shift-row" key={shift.id}>
                <button className="list-row" onClick={() => go(`/shift/${shift.id}`)}>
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
                      {hoursLabel(shift.breakdown?.hours ?? 8)}
                      {fillerName ? ` · ${fillerName}` : ''}
                    </span>
                  </span>
                  <StatusPill status={shift.status} />
                </button>
                <button
                  className="btn btn-quiet shift-delete"
                  aria-label={t('shift.deleteAria', { role: shift.role })}
                  disabled={deleting === shift.id}
                  onClick={() => void remove(shift)}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}

      {staff.length === 0 && (
        <div className="note-box">
          {t('staff.none')}{' '}
          <button className="btn btn-quiet" style={{ display: 'inline', minHeight: 0, padding: 0 }} onClick={() => go('/staff')}>
            {t('staff.add')} →
          </button>
        </div>
      )}
    </div>
  );
}
