import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { fmtDate, hoursLabel, peso, timeRange } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import type { ShiftDetail } from '../lib/types.ts';
import { Btn, Chip, CopyRow, Header, StatusPill, useApp } from '../ui.tsx';

const EXPIRY_MINUTES = 45;

function minutesSince(iso: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
}

export default function ShiftScreen({ shiftId }: { shiftId: string }) {
  const { reload, toast } = useApp();
  const [detail, setDetail] = useState<ShiftDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Stable per shift, so the effects below can list it and the poll keeps one timer per shift.
  const load = useCallback(async () => {
    try {
      const next = await api.shift(shiftId);
      setDetail(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    }
  }, [shiftId]);

  useEffect(() => {
    void load();
  }, [load]);

  const status = detail?.shift.status;
  useEffect(() => {
    if (!status || !['offered', 'filled'].includes(status)) return;
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [status, load]);

  const send = async () => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.sendOffers(detail.shift.id);
      setDetail(res.detail);
      await reload();
      toast(t('common.saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (offerId: string) => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.confirm(detail.shift.id, offerId);
      setDetail(next);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.resend(detail.shift.id);
      setDetail(res.detail);
      await reload();
      toast(t('common.saved'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (!detail) return;
    if (!window.confirm(`${t('live.close')}?`)) return;
    setBusy(true);
    setError(null);
    try {
      const next = await api.close(detail.shift.id);
      setDetail(next);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  if (!detail) {
    return (
      <div className="stack">
        <Header title={t('live.title')} back="/" />
        {error ? <div className="warn-box">{error}</div> : <div className="spin" />}
      </div>
    );
  }

  const { shift, offers, rank } = detail;
  const isDraft = shift.status === 'draft';
  const minutesLeft = Math.max(0, EXPIRY_MINUTES - minutesSince(shift.createdAt));
  const pending = offers.filter((o) => !o.response);
  // Every yes that covers a slot, not just the first: a two-slot shift is two people.
  const coveringNames = offers.filter((o) => o.covering).map((o) => o.staffName);
  const coveringLabel =
    coveringNames.length > 1
      ? `${coveringNames.slice(0, -1).join(', ')} and ${coveringNames[coveringNames.length - 1]}`
      : coveringNames[0];
  const preview = detail.costPreview;
  const cost = preview?.payable;
  const liveCost = cost?.totalCentavos ?? shift.costCentavos;

  return (
    <div className="stack" style={{ gap: 14 }}>
      <Header title={isDraft ? t('ask.title') : t('live.title')} sub={isDraft ? t('ask.sub') : undefined} back="/" />

      <div className="card stack-sm">
        <div className="row-between">
          <span className="h3">
            {shift.role} · {timeRange(shift.start, shift.end)}
          </span>
          <StatusPill status={shift.status} />
        </div>
        <span className="sub">
          {fmtDate(shift.date)} · {hoursLabel(cost?.hours ?? 8)}
          {shift.slots > 1 ? ` · ${shift.slots} people` : ''}
        </span>
        <div className="row-between" style={{ marginTop: 4 }}>
          <span className="tiny">{t('shift.total')}</span>
          {/* Today's price, not the one frozen at posting: the card and the Art. 94 note must agree. */}
          <span className="money" style={{ fontSize: 18 }}>
            ≈ {peso(liveCost)}
          </span>
        </div>
        {liveCost !== shift.costCentavos && (
          <div className="tiny">{t('live.repriced', { was: peso(shift.costCentavos) })}</div>
        )}
        {(cost?.holidayName || (cost?.nightHours ?? 0) > 0 || (cost?.otHours ?? 0) > 0) && (
          <div className="wrap">
            {cost?.holidayName && <Chip>{cost.holidayName}</Chip>}
            {(cost?.nightHours ?? 0) > 0 && <Chip>🌙 {cost?.nightHours}h</Chip>}
            {(cost?.otHours ?? 0) > 0 && <Chip>{t('shift.ot')} {cost?.otHours}h</Chip>}
          </div>
        )}
        {shift.note && <div className="note-box">“{shift.note}”</div>}
        {preview && !preview.payable.gate.holidayPayApplies && preview.ifHonored.totalCentavos > liveCost && (
          <div className="tiny">{t('shift.gateNote')}</div>
        )}
      </div>

      {isDraft ? (
        <>
          {rank.length === 0 ? (
            <div className="warn-box">{t('ask.noCandidates')}</div>
          ) : (
            <div className="list">
              {rank.map((candidate, index) => (
                <div className="card card-tight stack-sm" key={candidate.staffId}>
                  <span className="row" style={{ gap: 9 }}>
                    <span className="avatar" style={{ width: 32, height: 32, fontSize: 12 }}>
                      {index + 1}
                    </span>
                    <span className="grow">
                      <span className="name" style={{ display: 'block' }}>
                        {candidate.name}
                      </span>
                      <span className="meta">{peso(candidate.dailyRateCentavos)}/day</span>
                    </span>
                  </span>
                  <div className="wrap">
                    {candidate.reasons.map((reason, i) => (
                      <Chip key={i} tone={reason.key === 'ask.reason.restDay' || reason.key === 'ask.reason.shortRest' ? 'warn' : 'good'}>
                        {t(reason.key, reason.vars)}
                      </Chip>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && <div className="error-text">{error}</div>}

          <Btn variant="accent" size="lg" block onClick={() => void send()} disabled={busy || rank.length === 0}>
            {busy ? t('common.loading') : t('ask.sendLinks')}
          </Btn>
          <span className="tiny">{t('ask.sharedNote')}</span>
        </>
      ) : (
        <>
          {shift.status === 'expired' && <div className="warn-box">{t('live.expired')}</div>}
          {shift.status === 'closed' && <div className="note-box">{t('live.closed')}</div>}
          {shift.status === 'offered' && (
            <div className="tiny">{t('live.expiresIn', { n: minutesLeft })}</div>
          )}

          {(shift.status === 'filled' || shift.status === 'confirmed') && coveringLabel && (
            <div className="ok-box">
              {shift.status === 'confirmed'
                ? t(coveringNames.length > 1 ? 'live.confirmedMany' : 'live.confirmed', { name: coveringLabel })
                : t(coveringNames.length > 1 ? 'live.filledByMany' : 'live.filledBy', { name: coveringLabel })}
            </div>
          )}

          <div className="list">
            {offers.length === 0 && <div className="note-box">{t('live.nobody')}</div>}
            {offers.map((offer) => {
              const isConfirmed = Boolean(offer.confirmedAt);
              const isWinner = offer.covering;
              const elapsed = minutesSince(offer.respondedAt ?? offer.sentAt);
              return (
                <div className="card card-tight stack-sm" key={offer.id}>
                  <span className="row" style={{ gap: 9 }}>
                    <span className="avatar" style={{ width: 32, height: 32, fontSize: 12 }}>
                      {offer.response === 'yes' ? '✓' : offer.response === 'no' ? '✗' : '·'}
                    </span>
                    <span className="grow">
                      <span className="name" style={{ display: 'block' }}>
                        {offer.staffName}
                      </span>
                      <span className="meta">
                        {offer.response === 'yes'
                          ? `${t('live.yes')} · ${elapsed} ${t('common.minutes')}`
                          : offer.response === 'no'
                            ? t('live.no')
                            : t('live.waiting')}
                      </span>
                    </span>
                  </span>
                  {offer.response === 'yes' &&
                    (isConfirmed ? (
                      <Chip tone="good">Confirmed ✓</Chip>
                    ) : !offer.covering ? (
                      <Chip>{t('live.tooLate')}</Chip>
                    ) : (
                      <Btn size="sm" variant={isWinner ? 'primary' : 'soft'} block onClick={() => void confirm(offer.id)} disabled={busy}>
                        {t('live.confirm', { name: offer.staffName.split(' ')[0] })}
                      </Btn>
                    ))}
                </div>
              );
            })}
          </div>

          {shift.status !== 'closed' && (
            <div className="row" style={{ gap: 8 }}>
              {(shift.status === 'offered' || shift.status === 'expired') && (
                <Btn variant="ghost" className="btn-half" onClick={() => void resend()} disabled={busy || pending.length === 0}>
                  {t('live.resend')}
                </Btn>
              )}
              <Btn variant="ghost" className="btn-half" onClick={() => void close()} disabled={busy}>
                {t('live.close')}
              </Btn>
            </div>
          )}

          <div className="card stack-sm">
            <CopyRow value={detail.groupLink} label={t('ask.groupLink')} />
            <span className="tiny">{t('staff.inviteNote')}</span>
          </div>

          {error && <div className="error-text">{error}</div>}
        </>
      )}
    </div>
  );
}
