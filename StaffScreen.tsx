import { useState } from 'react';
import { api } from '../lib/api.ts';
import { dayName, dayShort, initials, normalizeMobile, parsePeso, peso } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { ROLES } from '../lib/roles.ts';
import type { Staff, State } from '../lib/types.ts';
import { Btn, Chip, Field, Header, useApp } from '../ui.tsx';

interface Draft {
  id: string | null;
  name: string;
  mobile: string;
  rate: string;
  restDay: number | null;
  roles: string[];
  unavailableWeekdays: number[];
  active: boolean;
}

const EMPTY: Draft = {
  id: null,
  name: '',
  mobile: '',
  rate: '',
  restDay: null,
  roles: [],
  unavailableWeekdays: [],
  active: true,
};

export default function StaffScreen() {
  const { state, applyState, toast } = useApp();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startNew = () => {
    setError(null);
    setDraft({ ...EMPTY });
  };

  const startEdit = (staff: Staff) => {
    setError(null);
    setDraft({
      id: staff.id,
      name: staff.name,
      mobile: staff.mobile,
      rate: String(staff.dailyRateCentavos / 100),
      restDay: staff.restDay,
      roles: [...staff.roles],
      unavailableWeekdays: [...staff.unavailableWeekdays],
      active: staff.active,
    });
  };

  /** One place for the busy flag, the error line and the saved toast. */
  const run = async (action: () => Promise<{ state: State }>, done = 'common.saved') => {
    setBusy(true);
    setError(null);
    try {
      applyState((await action()).state);
      setDraft(null);
      toast(t(done));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!draft) return;
    if (!draft.name.trim()) return setError(t('staff.nameRequired'));
    if (!normalizeMobile(draft.mobile)) return setError(t('staff.mobileInvalid'));
    if (!draft.rate.trim() || parsePeso(draft.rate) <= 0) return setError(t('staff.rateRequired'));

    const body = {
      name: draft.name.trim(),
      mobile: draft.mobile,
      dailyRateCentavos: parsePeso(draft.rate),
      restDay: draft.restDay,
      roles: draft.roles,
      unavailableWeekdays: draft.unavailableWeekdays,
      active: draft.active,
    };
    await run(() => (draft.id ? api.updateStaff(draft.id, body) : api.addStaff(body)));
  };

  const remove = async () => {
    if (!draft?.id) return;
    if (!window.confirm(t('staff.deleteConfirm', { name: draft.name }))) return;
    await run(() => api.deleteStaff(draft.id!), 'common.deleted');
  };

  /** Deactivating withdraws their answers on open shifts, so it asks first. */
  const setActive = async (id: string, name: string, active: boolean) => {
    if (!active && !window.confirm(t('staff.deactivateConfirm', { name }))) return;
    // Coming back does not re-mint their offers, so the toast says what to press next.
    await run(() => api.updateStaff(id, { active }), active ? 'staff.reactivated' : 'common.saved');
  };

  const toggle = (list: number[], value: number): number[] =>
    list.includes(value) ? list.filter((n) => n !== value) : [...list, value];

  const canSave = Boolean(state.business);

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Header title={t('staff.title')} sub={t('staff.sub')} />

      {!canSave && <div className="warn-box">{t('shift.needBusiness')}</div>}

      {draft ? (
        <div className="card stack" style={{ gap: 12 }}>
          <div className="row-between">
            <span className="h3">{draft.id ? t('common.edit') : t('staff.add')}</span>
            <button className="btn btn-quiet" onClick={() => setDraft(null)}>
              {t('common.cancel')}
            </button>
          </div>

          <Field label={t('staff.name')}>
            <input className="input" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Ana Reyes" autoFocus />
          </Field>

          <Field label={t('staff.mobile')} hint="09xx xxx xxxx">
            <input
              className="input mono"
              value={draft.mobile}
              onChange={(e) => setDraft({ ...draft, mobile: e.target.value })}
              placeholder="0917 123 4567"
              inputMode="tel"
            />
          </Field>

          <div className="two-col">
            <Field label={t('staff.rate')} hint={t('staff.rateHint')}>
              <input
                className="input mono"
                value={draft.rate}
                onChange={(e) => setDraft({ ...draft, rate: e.target.value })}
                inputMode="decimal"
                placeholder="520"
              />
            </Field>
            <Field label={t('staff.restDay')}>
              <select
                className="select"
                value={draft.restDay ?? -1}
                onChange={(e) => setDraft({ ...draft, restDay: e.target.value === '-1' ? null : Number(e.target.value) })}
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

          <Field label={t('staff.roles')} group>
            <div className="wrap">
              {ROLES.map((role) => (
                <button
                  key={role}
                  type="button"
                  className={`chip${draft.roles.includes(role) ? ' chip-good' : ''}`}
                  style={{ border: 0, cursor: 'pointer', padding: '8px 12px', fontSize: 13 }}
                  onClick={() =>
                    setDraft({ ...draft, roles: draft.roles.includes(role) ? draft.roles.filter((r) => r !== role) : [...draft.roles, role] })
                  }
                >
                  {role}
                </button>
              ))}
            </div>
          </Field>

          <Field label={t('staff.unavailable')} hint="e.g. not available on Wednesdays" group>
            <div className="wrap">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`chip${draft.unavailableWeekdays.includes(d) ? ' chip-warn' : ''}`}
                  style={{ border: 0, cursor: 'pointer', padding: '8px 12px', fontSize: 13 }}
                  onClick={() => setDraft({ ...draft, unavailableWeekdays: toggle(draft.unavailableWeekdays, d) })}
                >
                  {dayName(d)}
                </button>
              ))}
            </div>
          </Field>

          {error && <div className="error-text">{error}</div>}

          <div className="row">
            <Btn variant="primary" block onClick={() => void save()} disabled={busy || !canSave}>
              {busy ? t('common.loading') : t('common.save')}
            </Btn>
            {draft.id && (
              <>
                <Btn variant="ghost" disabled={busy} onClick={() => void remove()}>
                  {t('common.delete')}
                </Btn>
                <Btn variant="ghost" disabled={busy} onClick={() => void setActive(draft.id!, draft.name, !draft.active)}>
                  {draft.active ? t('staff.deactivate') : t('staff.reactivate')}
                </Btn>
              </>
            )}
          </div>
        </div>
      ) : (
        <Btn variant="primary" size="lg" block onClick={startNew} disabled={!canSave}>
          + {t('staff.add')}
        </Btn>
      )}

      <div className="list">
        {state.staff.length === 0 && !draft && <div className="note-box">{t('staff.none')}</div>}
        {state.staff.map((person) => (
          <button key={person.id} className="list-row" onClick={() => startEdit(person)}>
            <span className="avatar">{initials(person.name)}</span>
            <span className="grow">
              <span className="name" style={{ display: 'block' }}>
                {person.name}
                {!person.active && (
                  <span style={{ marginLeft: 6 }}>
                    <Chip tone="warn">{t('staff.inactive')}</Chip>
                  </span>
                )}
              </span>
              <span className="meta" style={{ display: 'block' }}>
                {peso(person.dailyRateCentavos)}/day · {t('staff.restDay')}:{' '}
                {person.restDay == null ? t('staff.restNone') : dayName(person.restDay)}
              </span>
              <span className="meta mono" style={{ display: 'block' }}>
                {person.mobile}
              </span>
              {person.roles.length > 0 && (
                <span className="wrap" style={{ marginTop: 5 }}>
                  {person.roles.map((role) => (
                    <Chip key={role}>{role}</Chip>
                  ))}
                  {person.unavailableWeekdays.length > 0 && (
                    <Chip tone="warn">
                      {t('staff.unavailable')} {person.unavailableWeekdays.map((d) => dayShort(d)).join(', ')}
                    </Chip>
                  )}
                </span>
              )}
            </span>
            <span className="tiny">✎</span>
          </button>
        ))}
      </div>

      <div className="card stack-sm">
        <span className="h3">{t('staff.invite')}</span>
        <p className="tiny">{t('staff.inviteNote')}</p>
      </div>
    </div>
  );
}
