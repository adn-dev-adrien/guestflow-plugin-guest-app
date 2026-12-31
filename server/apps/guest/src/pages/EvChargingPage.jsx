/**
 * « Recharge » (specs/guest-app/guest-app-ev-charging.md rules 14-16) — the garage socket seen by the stay: the price while it is not the payer, with
 * « Demander une recharge » as the server offers it (specs/guest-app/guest-app-ev-charge-request.md rules 1-11: confirmed, never queued); the charge in progress (kWh, amount, state, the reading's time) read again every 30 s while the page is visible; the stay's finished charges,
 * each in the state of its own line (to pay, paid, offered), with « Régler maintenant » for what the note asks. Every figure and sentence is the server's.
 */
import { useState } from 'react';
import AppBar from '../components/AppBar';
import { ArrivalSignalSent } from '../components/ArrivalSignalSheet';
import BottomSheet from '../components/BottomSheet';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import Icon from '../components/Icon';
import NotePayButton from '../components/NotePayButton';
import Skeleton from '../components/Skeleton';
import { useSession } from '../hooks/useSession';
import { useLoad } from '../hooks/useLoad';
import { useVisiblePolling } from '../hooks/useHome';
import { api } from '../services/api';
import { useT } from '../i18n';

const REFRESH_MS = 30 * 1000;

export default function EvChargingPage() {
  const t = useT();
  const { lang } = useSession();
  const charge = useLoad(() => api.evCharging(), [lang]);
  const note = useLoad(() => api.note(), [lang]);
  useVisiblePolling(charge.reload, REFRESH_MS);
  const view = charge.data;
  const owed = view && view.past.some((c) => c.state === 'due') && note.data && note.data.payable ? note.data.payable : null;
  const active = view && view.active;
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // A demo session stores nothing: its sent line lives here.
  const [demoSent, setDemoSent] = useState(null);
  const ask = view && (demoSent ? { state: 'sent', label: demoSent } : view.request);
  const refused = error && error.code === 'EV_REQUEST_CLOSED';

  const open = () => { setError(null); setAsking(true); };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.requestEvCharge();
      if (out.demo) setDemoSent(out.sentLabel);
      await charge.reload();
      setAsking(false);
    } catch (err) {
      setError(err);
      if (err.code === 'EV_REQUEST_CLOSED') await charge.reload();
    }
    setBusy(false);
  };

  return (
    <div className="scroll enter">
      <AppBar title={t('ev.title')} back="/" />
      <div className="pad">
        {charge.error && !view ? <ErrorAlert error={charge.error} onRetry={charge.reload} /> : null}
        {!view && !charge.error ? <Skeleton lines={4} label={t('common.loading')} /> : null}
        {view && !active ? (
          <EmptyState icon="evCharging" title={view.priceLabel} text={ask && (ask.state === 'early' || ask.state === 'away') ? ask.label : undefined}>
            {ask && ask.state === 'open' ? <button type="button" className="btn block" onClick={open}>{ask.label}</button> : null}
            {ask && ask.state === 'sent' ? <ArrivalSignalSent label={ask.label} /> : null}
          </EmptyState>
        ) : null}
        {active ? (
          <section className={`evlive${active.stale ? ' stale' : ''}`} aria-label={t('ev.title')} aria-live="polite">
            <p className="evamount fig">{active.amountLabel}</p>
            <p className="evkwh fig">{active.energyLabel}</p>
            <p className="evmeta">{active.priceLabel} · {active.sinceLabel}</p>
            <p className="evstate"><Icon name="evCharging" /> {active.stateLabel}</p>
            <p className="evread">{active.readLabel}</p>
          </section>
        ) : null}
        {view && view.past.length ? (
          <section className="notesec" aria-label={t('ev.past')}>
            <h2>{t('ev.past')}</h2>
            <ul className="lines">
              {view.past.map((c) => (
                <li key={c.endedAt}>
                  <span>{c.energyLabel}<small>{c.dateLabel} · {t(`ev.${c.state}`)}</small></span>
                  <b className="fig">{c.amountLabel}</b>
                </li>
              ))}
            </ul>
            {owed ? <NotePayButton label={t('ev.pay', { amount: owed.amountLabel })} /> : null}
          </section>
        ) : null}
      </div>
      <BottomSheet open={asking} onClose={() => setAsking(false)} label={t('ev.ask.title')}>
        <h3>{t('ev.ask.title')}</h3>
        <div style={{ display: 'grid', gap: 14 }}>
          <p>{t('ev.ask.text')}</p>
          {error ? <ErrorAlert error={error} /> : null}
          {refused ? null : <button type="button" className="btn block" disabled={busy} onClick={send}>{t('signal.confirm')}</button>}
          <button type="button" className="btn ghost block" disabled={busy} onClick={() => setAsking(false)}>{t('signal.cancel')}</button>
        </div>
      </BottomSheet>
    </div>
  );
}
