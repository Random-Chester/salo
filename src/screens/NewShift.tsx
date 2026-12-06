import { useMemo, useState } from 'react';
import { api } from '../lib/api.ts';
import { addDays, fmtDate, hoursLabel, peso, timeOptions, timeRange, todayISO } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { computeWithPolicy, holidayMap } from '../lib/rules.ts';
import { ROLES } from '../lib/roles.ts';
import { Btn, Chip, Field, Header, Stepper, go, useApp } from '../ui.tsx';

function medianRate(rates: number[]): number {
  if (!rates.length) return 50000;
  const sorted = [...rates].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

export default function NewShift() {
  const { state, toast } = useApp();
  const business = state.business;
  const [date, setDate] = useState(todayISO());
  const [start, setStart] = useState('07:00');
  const [end, setEnd] = useState('15:00');
  const [role, setRole] = useState('Barista');
  const [slots, setSlots] = useState(1);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rate = medianRate(state.staff.filter((s) => s.active).map((s) => s.dailyRateCentavos));

  const preview = useMemo(() => {
    if (!business) return null;
    return computeWithPolicy({
      date,
      start,
      end,
      dailyRateCentavos: rate,
      restDay: business.restDay,
      holidays: holidayMap(state.holidays),
      profile: { type: business.type, headcount: business.headcount, honorExemptPremiums: business.honorExemptPremiums },
    });
  }, [business, date, start, end, rate, state.holidays]);

  if (!business) {
    return (
      <div className="stack">
        <Header title={t('shift.title')} back="/" />
        <div className="warn-box">{t('shift.needBusiness')}</div>
        <Btn onClick={() => go('/setup')}>{t('home.setupFirst')}</Btn>
      </div>
    );
  }

  const valid = start !== end;
  const payable = preview?.payable;
  const ifHonored = preview?.ifHonored;
  const gateApplies = payable?.gate.holidayPayApplies ?? true;
  const holidayPremiumDifference = (ifHonored?.totalCentavos ?? 0) - (payable?.totalCentavos ?? 0);

  const create = async () => {
    if (!valid) return setError(t('shift.invalidTime'));
    setBusy(true);
    setError(null);
    try {
      const detail = await api.createShift({ date, start, end, role, slots, note });
      toast(t('shift.internalOnly'));
      go(`/shift/${detail.shift.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Header title={t('shift.title')} sub={t('shift.sub')} back="/" />

      <Field label={t('shift.date')}>
        <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>

      <div className="row" style={{ gap: 8 }}>
        <Btn size="sm" variant="ghost" onClick={() => setDate(todayISO())}>
          {t('common.today')}
        </Btn>
        <Btn size="sm" variant="ghost" onClick={() => setDate(addDays(date, 1))}>
          +1
        </Btn>
      </div>

      <div className="two-col">
        <Field label={t('shift.start')}>
          <select className="select" value={start} onChange={(e) => setStart(e.target.value)}>
            {timeOptions().map((time) => (
              <option key={time} value={time}>
                {time}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('shift.end')}>
          <select className="select" value={end} onChange={(e) => setEnd(e.target.value)}>
            {timeOptions().map((time) => (
              <option key={time} value={time}>
                {time}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field label={t('shift.role')} group>
        <div className="wrap">
          {ROLES.map((option) => (
            <button
              key={option}
              type="button"
              className={`chip${role === option ? ' chip-good' : ''}`}
              style={{ border: 0, cursor: 'pointer', padding: '9px 13px', fontSize: 13 }}
              onClick={() => setRole(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </Field>

      <Field label={t('shift.slots')} group>
        <div className="card-flat">
          <Stepper value={slots} onChange={setSlots} min={1} max={5} suffix="people" />
        </div>
      </Field>

      <Field label={`${t('shift.note')} (${t('common.optional')})`}>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('shift.notePlaceholder')} maxLength={120} />
      </Field>

      {payable && ifHonored && (
        <div className="preview stack-sm">
          <div className="row-between">
            <span className="when">
              {fmtDate(date)} · {timeRange(start, end)}
            </span>
            {payable.overnight && <span className="chip chip-dark">{t('shift.overnight')}</span>}
          </div>
          <div className="when" style={{ opacity: 0.85, fontWeight: 600 }}>
            {hoursLabel(payable.hours)}
          </div>
          <div>
            <div className="tiny" style={{ color: 'rgba(255,255,255,.75)', marginTop: 10 }}>
              {t('shift.total')}
            </div>
            <div className="amount">≈ {peso(payable.totalCentavos)}</div>
          </div>
          <div className="line">
            <span>
              {t('shift.basePay')} {peso(payable.baseCentavos)}
            </span>
            <span>
              {payable.holidayName ? `${payable.holidayName} ×${payable.effectiveMultiplier.toFixed(2)}` : `×${payable.effectiveMultiplier.toFixed(2)}`}
            </span>
          </div>
          <div className="row wrap" style={{ gap: 5, marginTop: 8 }}>
            {payable.nightHours > 0 && <Chip tone="dark">🌙 {payable.nightHours}h {t('shift.night')}</Chip>}
            {payable.otHours > 0 && <Chip tone="dark">{t('shift.ot')} {payable.otHours}h</Chip>}
            {payable.holidayName && <Chip tone="dark">{payable.holidayName}</Chip>}
            {payable.dayKind === 'rest' && <Chip tone="dark">Rest day</Chip>}
          </div>
          {!gateApplies && holidayPremiumDifference > 0 && (
            <div className="note">
              {t('shift.gateNote')} {t('shift.costIfHonored', { amount: peso(ifHonored.totalCentavos) })}
            </div>
          )}
        </div>
      )}

      {payable && <div className="tiny">{t('shift.basePayNote')} · {peso(rate)}</div>}

      {business.minWageCentavos != null && rate < business.minWageCentavos && (
        <div className="warn-box">
          {t('shift.wageWarn', {
            rate: peso(rate),
            min: peso(business.minWageCentavos),
            region: state.business?.region ?? '',
          })}
        </div>
      )}

      {error && <div className="error-text">{error}</div>}

      <Btn variant="accent" size="lg" block onClick={() => void create()} disabled={busy || !valid}>
        {busy ? t('common.loading') : `${t('shift.ask')} →`}
      </Btn>
    </div>
  );
}
