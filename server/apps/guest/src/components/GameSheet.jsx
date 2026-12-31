/**
 * GameSheet — a game opened (specs/guest-app/guest-app-game-library.md rules 8-11, 32-37): its photos, its facts, the server's
 * presentation and what the stay can do with it. Every state, price and right comes from the server; a refusal is shown here and the
 * shelf is read again.
 *
 * Props: `game`, `library` (the body of `GET /games`), `attempt` (ref holding the Idempotency-Key of an unanswered order),
 * `onFresh(library)` (a write answered with the fresh list), `onRefused()`, `onClose()`.
 * Also exports `PriceLogo({ game })`, the corner logo of a paid game, on the shelf and here.
 */
import { useState } from 'react';
import BottomSheet from './BottomSheet';
import ErrorAlert from './ErrorAlert';
import Banner from './Banner';
import Photo from './Photo';
import PhotoViewer from './PhotoViewer';
import TextBlock from './blocks/TextBlock';
import { newKey } from './CartBody';
import { useOnline } from '../hooks/useOnline';
import { api, warmWorker } from '../services/api';
import { useT } from '../i18n';

export function PriceLogo({ game }) {
  const t = useT();
  if (!game.badgeLabel) return null;
  return <span className="gprice" role="img" aria-label={t('games.paid', { price: game.priceLabel })}>{game.badgeLabel}</span>;
}

export default function GameSheet({
  game, library, attempt, onFresh, onRefused, onClose,
}) {
  const t = useT();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [zoom, setZoom] = useState(null);
  const { canOrder, closedLabel, limitLabel, cardAvailable } = library;
  const off = busy || !online;

  const run = async (write) => {
    setBusy(true);
    setError(null);
    try {
      const fresh = await write();
      if (fresh) {
        onFresh(fresh);
        warmWorker(['/games']); // the offline copy follows what was just written
      }
    } catch (err) {
      setError(err);
      if (err.code !== 'NETWORK') onRefused();
    } finally {
      setBusy(false);
    }
  };
  const order = (payment) => run(async () => {
    const signature = `${game.id}:${payment}`;
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: newKey() };
    try {
      const out = await api.orderGame(game.id, payment, { key: attempt.current.key });
      attempt.current = null;
      if (out.paymentUrl) { window.location.assign(out.paymentUrl); return null; }
      return out.games;
    } catch (err) {
      if (err.code !== 'NETWORK' && err.code !== 'ORDER_IN_PROGRESS') attempt.current = null;
      throw err;
    }
  });

  const collect = game.borrowable ? <p>{t('games.collect', { place: library.pickupPlace.charAt(0).toLowerCase() + library.pickupPlace.slice(1) })}</p> : null;
  const toOrder = game.borrowable || Boolean(game.priceLabel && !game.ordered);
  const note = game.noteLabel || (canOrder && game.action === 'none' && game.borrowable && game.state === 'available' ? limitLabel : null);
  const mine = game.state === 'reserved' || game.state === 'yours';

  return (
    <BottomSheet open onClose={onClose} labelledBy="game-title">
      <div className="gphotos">
        <div className="gcar">
          {game.photos.map((url, i) => (
            <Photo key={url} as="button" type="button" src={url} aria-label={t('games.photo', { n: i + 1 })} onClick={() => setZoom(i)} imgSizes="(min-width: 900px) 520px, 100vw" />
          ))}
        </div>
        <PriceLogo game={game} />
        {game.photos.length > 1 ? <span className="gn">{t('games.photos', { n: game.photos.length })}</span> : null}
      </div>
      <h3 id="game-title">{game.name}</h3>
      <dl className="gfacts">
        {[['games.ageFact', game.agesLabel], ['games.players', game.playersLabel], ['games.duration', game.durationLabel]].filter(([, v]) => v).map(([key, value]) => (
          <div key={key}><dt>{t(key)}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      <TextBlock block={{ html: game.html }} />
      {note ? <Banner tone={mine ? 'ok' : game.state === 'taken' || note === limitLabel ? 'warn' : 'mut'}>{note}</Banner> : null}
      {!canOrder && toOrder ? (
        <>
          <button type="button" className="btn block" disabled>{game.borrowable ? t('games.reserveOff') : game.priceLabel}</button>
          <p>{closedLabel}</p>
        </>
      ) : null}
      {canOrder && game.action === 'reserve' ? (
        <>
          <button type="button" className="btn block" disabled={off} aria-busy={busy} onClick={() => run(() => api.reserveGame(game.id))}>{t('games.reserve')}</button>
          {collect}
        </>
      ) : null}
      {canOrder && game.action === 'order' ? (
        <>
          <div className="gprow"><span>{t('games.wholeStay')}</span><b>{game.priceLabel}</b></div>
          {cardAvailable ? <button type="button" className="btn block" disabled={off} aria-busy={busy} onClick={() => order('card')}>{t('games.payNow')}</button> : null}
          <button type="button" className={`btn block${cardAvailable ? ' ghost' : ''}`} disabled={off} aria-busy={busy} onClick={() => order('note')}>{t('games.addNote')}</button>
          {collect}
        </>
      ) : null}
      {game.state === 'reserved' ? collect : null}
      {canOrder && game.borrowable && game.playable && !game.url && game.priceLabel && !game.ordered ? <p>{t('games.playAfter')}</p> : null}
      {game.cancellable ? <button type="button" className="btn ghost block" disabled={off} aria-busy={busy} onClick={() => run(() => api.cancelGameLoan(game.loanId))}>{t('games.cancel')}</button> : null}
      {game.state === 'reserved' && !game.cancellable ? <p>{t('games.changeMind')}</p> : null}
      {game.url ? <a className={`btn block${game.borrowable ? ' ghost' : ''}`} href={game.url} target="_blank" rel="noopener noreferrer">{t('games.play')}</a> : null}
      {!online && (game.action !== 'none' || game.cancellable) ? <p className="hint">{t('net.needed')}</p> : null}
      {error ? <ErrorAlert error={error} /> : null}
      {zoom !== null ? <PhotoViewer items={game.photos.map((url) => ({ image: { url, alt: game.name } }))} start={zoom} onClose={() => setZoom(null)} /> : null}
    </BottomSheet>
  );
}
