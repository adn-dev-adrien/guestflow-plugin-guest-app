/**
 * « Ludothèque » (specs/guest-app/guest-app-game-library.md rules 5-13, 32-37): the stay's games, the filter band and the photo
 * shelf. The open game is a history entry, so the phone's back gesture closes its sheet and leaves the filters and the scroll alone.
 */
import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import AppBar from '../components/AppBar';
import EmptyState from '../components/EmptyState';
import ErrorAlert from '../components/ErrorAlert';
import GameFilterBar from '../components/GameFilterBar';
import GameSheet, { PriceLogo } from '../components/GameSheet';
import Photo from '../components/Photo';
import Skeleton from '../components/Skeleton';
import { useLoad } from '../hooks/useLoad';
import { useSession } from '../hooks/useSession';
import { api } from '../services/api';
import { NO_FILTER, filterGames } from '../utils/gameFilters';
import { useT } from '../i18n';

/** The page's content, from the list the server shaped: also what the Studio's preview draws. `onShow(gameId)` opens a game. */
export function GamesView({ data, onShow }) {
  const t = useT();
  const [filters, setFilters] = useState(NO_FILTER);
  const shown = filterGames(data.games, filters);
  const filtered = Object.keys(NO_FILTER).some((key) => filters[key] !== NO_FILTER[key]);
  return (
    <>
      {data.mine.length ? (
        <div className="pad">
          <section className="gmine" aria-labelledby="games-yours">
            <h2 id="games-yours">{t('games.yours')}</h2>
            {data.mine.map((loan) => (
              <div key={loan.loanId}>
                <span><b>{loan.name}</b><small>{loan.hint}</small></span>
                <button type="button" className="chip" aria-label={`${t('games.see')} ${loan.name}`} onClick={() => onShow(loan.gameId)}>{t('games.see')}</button>
              </div>
            ))}
          </section>
        </div>
      ) : null}
      <GameFilterBar games={data.games} filters={filters} onChange={setFilters} />
      <div className="pad">
        <p className="gcount" aria-live="polite">{t('games.count', { n: shown.length })}</p>
        {shown.length ? (
          <div className="shelf">
            {shown.map((game) => (
              <button key={game.id} type="button" className="gcard" onClick={() => onShow(game.id)}>
                <Photo as="span" src={game.photos[0]} imgSizes="(min-width: 900px) 280px, 50vw">
                  <PriceLogo game={game} />
                  <span className={`gtag ${game.state}`}>{game.stateLabel}</span>
                </Photo>
                <b>{game.name}</b>
                <small>{[game.agesLabel, game.playersLabel, game.durationLabel?.replaceAll(' ', '\u00a0')].filter(Boolean).join(' · ')}</small>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState icon="game" title={t('games.none')}>
            {filtered ? <button type="button" className="btn ghost" onClick={() => setFilters(NO_FILTER)}>{t('games.clear')}</button> : null}
          </EmptyState>
        )}
      </div>
    </>
  );
}

export default function GamesPage() {
  const t = useT();
  const { lang } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const shelf = useLoad(() => api.games(), [lang]);
  // The key of an order whose answer was lost: kept while the sheet is closed, so the next tap is the same order.
  const attempt = useRef(null);
  const openId = (location.state && location.state.game) || null;
  const openRef = useRef(openId);
  openRef.current = openId;

  const show = (id) => navigate('/ludotheque', { state: { game: id } });
  // The sheet calls this after its closing animation: a back gesture meanwhile already left the entry.
  const close = () => { if (openRef.current !== null) navigate(-1); };

  const { data } = shelf;
  if (!data) {
    return (
      <div className="scroll enter">
        <AppBar title={t('games.title')} back="/" />
        {shelf.error ? <div className="pad"><ErrorAlert error={shelf.error} onRetry={shelf.reload} /></div> : <Skeleton blocks={2} lines={2} label={t('common.loading')} />}
      </div>
    );
  }

  const open = data.games.find((g) => g.id === openId) || null;

  return (
    <>
      <div className="scroll enter">
        <AppBar title={t('games.title')} back="/" />
        <GamesView data={data} onShow={show} />
      </div>
      {open ? <GameSheet key={open.id} game={open} library={data} attempt={attempt} onFresh={shelf.set} onRefused={shelf.reload} onClose={close} /> : null}
    </>
  );
}
