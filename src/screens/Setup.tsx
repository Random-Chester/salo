import { useState } from 'react';
import { api } from '../lib/api.ts';
import { REGIONS, regionByCode } from '../lib/ph.ts';
import { entitlementGate } from '../lib/rules.ts';
import { dayName, parsePeso, peso } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { BusinessType } from '../lib/types.ts';
import { Btn, Chip, Field, Header, Stepper, go, useApp } from '../ui.tsx';

const TYPES: BusinessType[] = ['retail_service', 'food', 'other'];

export default function Setup({ create = false }: { create?: boolean }) {
  const { state, applyState, toast } = useApp();
  const existing = create ? null : state.business;
  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<BusinessType>(existing?.type ?? 'food');
  const [headcount, setHeadcount] = useState(existing?.headcount ?? 7);
  const [region, setRegion] = useState(existing?.region ?? 'R6');
  const [cutoff, setCutoff] = useState<15 | 30>(existing?.cutoffDays ?? 15);
  // A saved "no rest day" is null, and must stay null rather than turning into Sunday on save.
  const [restDay, setRestDay] = useState<number | null>(existing ? existing.restDay : 0);
  const [minWage, setMinWage] = useState(
    existing?.minWageCentavos != null ? String(existing.minWageCentavos / 100) : ''
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const gate = entitlementGate({ type, headcount, honorExemptPremiums: existing?.honorExemptPremiums ?? false });
  const regionInfo = regionByCode(region);

  const save = async () => {
    if (!name.trim()) return setError(t('setup.nameRequired'));
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: name.trim(),
        type,
        headcount,
        region,
        cutoffDays: cutoff,
        restDay,
        minWageCentavos: minWage.trim() ? parsePeso(minWage) : null,
      };
      const res = create ? await api.createBusiness(body) : await api.saveBusiness(body);
      applyState(res.state);
      toast(t('common.saved'));
      go(create ? '/' : '/staff');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 16 }}>
      <Header
        title={create ? t('setup.newTitle') : t('setup.title')}
        sub={create ? t('setup.newSub') : t('setup.sub')}
        back={create || existing ? '/' : undefined}
      />

      <Field label={t('setup.name')}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nena’s Carinderia" />
      </Field>

      <Field label={t('setup.type')} group>
        <div className="segmented">
          {TYPES.map((option) => (
            <button key={option} className={type === option ? 'on' : ''} onClick={() => setType(option)}>
              {t(`setup.type.${option}`)}
            </button>
          ))}
        </div>
      </Field>

      <Field label={t('setup.headcount')} hint={t('setup.headcountNote')} group>
        <div className="card-flat">
          <Stepper value={headcount} onChange={setHeadcount} min={1} max={60} suffix="people" />
        </div>
      </Field>

      <Field label={t('setup.region')}>
        <select
          className="select"
          value={region}
          onChange={(e) => {
            const code = e.target.value;
            setRegion(code);
            const info = regionByCode(code);
            if (info?.minWageCentavos && !minWage.trim()) setMinWage(String(info.minWageCentavos / 100));
          }}
        >
          {REGIONS.map((r) => (
            <option key={r.code} value={r.code}>
              {r.name}
            </option>
          ))}
        </select>
      </Field>

      <div className="two-col">
        <Field label={t('setup.cutoff')}>
          <select className="select" value={cutoff} onChange={(e) => setCutoff(Number(e.target.value) as 15 | 30)}>
            <option value={15}>15</option>
            <option value={30}>30</option>
          </select>
        </Field>
        <Field label={t('setup.restDay')}>
          <select
            className="select"
            value={restDay ?? -1}
            onChange={(e) => setRestDay(e.target.value === '-1' ? null : Number(e.target.value))}
          >
            <option value={-1}>{t('staff.restNone')}</option>
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <option key={d} value={d}>
                {dayName(d)}
              </option>
            ))}
          </select>
        </Field>
      </div>

      <Field
        label={t('setup.minWage')}
        hint={
          regionInfo?.minWageCentavos && region === 'NCR'
            ? `${peso(regionInfo.minWageCentavos)} NCR non-agri · ${peso(regionInfo.smallBusinessMinWageCentavos ?? 0)} retail/service ≤${regionInfo.smallBusinessMaxHeadcount}`
            : t('setup.minWageNote')
        }
      >
        <input className="input mono" value={minWage} onChange={(e) => setMinWage(e.target.value)} inputMode="decimal" placeholder="755" />
      </Field>

      <div className="card stack-sm">
        <span className="h3">{t('setup.gate')}</span>
        {[
          { key: 'gate.holiday', applies: gate.holidayPayApplies, article: 'Art. 94(a)' },
          { key: 'gate.nsd', applies: gate.nsdApplies, article: 'Book III, Rule II' },
          { key: 'gate.sild', applies: gate.sildApplies, article: 'Book III' },
        ].map((row) => (
          <div className="row-between" key={row.key} style={{ paddingTop: 6 }}>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>{t(row.key)}</span>
            <Chip tone={row.applies ? 'good' : 'warn'}>
              {row.applies ? t('gate.required') : t('gate.exempt')}
            </Chip>
          </div>
        ))}
        <div className="note-box" style={{ marginTop: 6 }}>
          {t('gate.explainer')}
        </div>
        {!gate.holidayPayApplies && <div className="tiny">{t('gate.optionalNote')}</div>}
      </div>

      {error && <div className="error-text">{error}</div>}

      <Btn variant="primary" size="lg" block onClick={() => void save()} disabled={busy}>
        {busy ? t('common.loading') : t('setup.save')}
      </Btn>
    </div>
  );
}
