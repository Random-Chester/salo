import { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api.ts';
import { fmtDate, hoursLabel, peso, timeRange } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { GroupView as GroupViewData } from '../lib/types.ts';
import { Logo } from '../ui.tsx';

export default function GroupView({ token }: { token: string }) {
  const [view, setView] = useState<GroupViewData | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .groupView(token)
      .then((data) => {
        setView(data);
        // Only one person on the list: pick them, so the first tap is the answer.
        if (data.staff.length === 1) setSelected(data.staff[0].id);
      })
      .catch((err: unknown) => setError(errorText(err)));
  }, [token]);

  const respond = async (response: 'yes' | 'no') => {
    if (!selected) {
      setError(t('g.pick'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.respondGroup(token, selected, response);
      setView(res.view);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (error && !view) {
    return (
      <div className="public">
        <div className="public-card stack-sm" style={{ marginTop: 40 }}>
          <span className="h2">{t('common.badLink')}</span>
          <p className="sub">{error}</p>
        </div>
      </div>
    );
  }

  if (!view) {
    return (
      <div className="boot">
        <div className="spin" />
      </div>
    );
  }

  const { shift, staff, outcome, winnerName, businessName, needed } = view;

  return (
    <div className="public">
      <div className="public-head">
        <span className="brand-mark" style={{ width: 30, height: 30, borderRadius: 9 }}>
          <Logo size={20} />
        </span>
        {businessName}
      </div>

      <div className="public-card stack-sm">
        <span className="tiny">{t('g.title')}</span>
        <span className="h2">
          {shift.role} · {fmtDate(shift.date)}
        </span>
        <span className="sub">
          {timeRange(shift.start, shift.end)} · {hoursLabel(shift.breakdown?.hours ?? 8)}
        </span>
        {shift.note && <span className="tiny">“{shift.note}”</span>}
        <div style={{ marginTop: 12 }}>
          <span className="tiny">≈ {t('s5.earn')}</span>
          <div className="public-earn">{peso(view.takeHomeCentavos)}</div>
        </div>
      </div>

      {outcome === 'open' ? (
        <div className="public-card stack">
          <span className="h3">{t('g.who')}</span>
          {shift.slots > 1 && needed > 0 && (
            <span className="tiny">{needed === 1 ? t('g.neededOne') : t('g.neededMany', { count: needed })}</span>
          )}
          <div className="wrap">
            {staff.map((person) => (
              <button
                key={person.id}
                type="button"
                className={`chip chip-choice${selected === person.id ? ' chip-good' : ''}`}
                style={{
                  border: selected === person.id ? '1px solid var(--green)' : '1px solid var(--line)',
                  background: selected === person.id ? 'var(--green-soft)' : '#fff',
                  padding: '11px 14px',
                  fontSize: 14,
                  cursor: 'pointer',
                }}
                onClick={() => {
                  setSelected(person.id);
                  setError(null);
                }}
              >
                {person.name}
                {person.responded === 'yes' ? ' ✓' : person.responded === 'no' ? ' ✗' : ''}
              </button>
            ))}
          </div>

          <div className="big-actions">
            <button className="answer-yes" onClick={() => void respond('yes')} disabled={busy}>
              {t('s5.yes')}
            </button>
            <button className="answer-no" onClick={() => void respond('no')} disabled={busy}>
              {t('s5.no')}
            </button>
          </div>
          {error && <div className="error-text">{error}</div>}
          <span className="tiny">{t('g.note')}</span>
        </div>
      ) : (
        <div className="public-card celebrate stack-sm">
          <div className="emoji">{outcome === 'closed' || !winnerName ? '🔒' : '✅'}</div>
          <span className="h3">
            {outcome === 'closed' || !winnerName
              ? t('g.closed')
              : t(shift.slots > 1 ? 'g.filledMany' : 'g.filled', { name: winnerName })}
          </span>
        </div>
      )}
    </div>
  );
}
