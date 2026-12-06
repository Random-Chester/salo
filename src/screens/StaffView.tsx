import { useEffect, useState } from 'react';
import { api, errorText } from '../lib/api.ts';
import { fmtDate, hoursLabel, peso, timeRange } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { StaffView as StaffViewData } from '../lib/types.ts';
import { Logo } from '../ui.tsx';

export default function StaffView({ token }: { token: string }) {
  const [view, setView] = useState<StaffViewData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answerError, setAnswerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .staffView(token)
      .then(setView)
      .catch((err: unknown) => setLoadError(errorText(err)));
  }, [token]);

  const respond = async (response: 'yes' | 'no') => {
    setBusy(true);
    setAnswerError(null);
    try {
      const res = await api.respondStaff(token, response);
      setView(res.view);
    } catch (err) {
      setAnswerError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (loadError) {
    return (
      <div className="public">
        <div className="public-card stack-sm" style={{ marginTop: 40 }}>
          <span className="h2">{t('common.badLink')}</span>
          <p className="sub">{loadError}</p>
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

  const { shift, staff, outcome, winnerName, takeHomeCentavos, businessName, consent } = view;
  const firstName = staff.name.split(' ')[0];

  return (
    <div className="public">
      <div className="public-head">
        <span className="brand-mark" style={{ width: 30, height: 30, borderRadius: 9 }}>
          <Logo size={20} />
        </span>
        {businessName}
      </div>

      <div className="public-card stack-sm">
        <span className="tiny">{t('s5.hello')}</span>
        <span className="h2">
          {shift.role} · {fmtDate(shift.date)}
        </span>
        <span className="sub">
          {timeRange(shift.start, shift.end)} · {hoursLabel(shift.breakdown?.hours ?? 8)}
        </span>
        {shift.note && <span className="tiny">“{shift.note}”</span>}

        <div style={{ marginTop: 14 }}>
          <span className="tiny">≈ {t('s5.earn')}</span>
          <div className="public-earn">{peso(takeHomeCentavos)}</div>
        </div>

        {outcome === 'open' && (
          <div className="big-actions">
            <button className="answer-yes" onClick={() => void respond('yes')} disabled={busy}>
              {t('s5.yes')}
            </button>
            <button className="answer-no" onClick={() => void respond('no')} disabled={busy}>
              {t('s5.no')}
            </button>
            <span className="tiny" style={{ textAlign: 'center' }}>
              {t('s5.tapNote')}
            </span>
            {answerError && <div className="error-text">{answerError}</div>}
          </div>
        )}

        {outcome === 'answered-yes' && (
          <div className="celebrate stack-sm">
            <div className="emoji">✅</div>
            <span className="h3">
              {shift.status === 'confirmed'
                ? t('s5.confirmed')
                : t('s5.thanksYes', { name: firstName })}
            </span>
            {shift.status !== 'confirmed' && <span className="tiny">{t('s5.pending')}</span>}
          </div>
        )}

        {outcome === 'answered-no' && (
          <div className="celebrate stack-sm">
            <div className="emoji">🙏</div>
            <span className="h3">{t('s5.thanksNo')}</span>
          </div>
        )}

        {outcome === 'late' && (
          <div className="celebrate stack-sm">
            <div className="emoji">🤝</div>
            <span className="h3">{t('s5.late', { name: winnerName ?? '—' })}</span>
            <span className="tiny">{t('s5.lateSub')}</span>
          </div>
        )}

        {outcome === 'closed' && (
          <div className="celebrate stack-sm">
            <div className="emoji">🔒</div>
            <span className="h3">{t('s5.closed')}</span>
            <span className="tiny">{t('s5.closedSub')}</span>
          </div>
        )}
      </div>

      <p className="tiny" style={{ textAlign: 'center' }}>
        {t('s5.noLogin')}
      </p>
      <p className="tiny" style={{ textAlign: 'center', opacity: 0.8 }}>
        {consent}
      </p>
    </div>
  );
}
