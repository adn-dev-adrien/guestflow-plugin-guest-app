/**
 * GameFilterBar — the one band of « Ludothèque » (specs/guest-app/guest-app-game-library.md rule 7): the search by name beside
 * « Qui joue ? », whose sheet holds the players, the youngest's age and the type. Every choice applies at once.
 *
 * Props: `games` (the whole shelf), `filters` (`{ age, players, kind, q }`), `onChange(filters)`.
 */
import { useRef, useState } from 'react';
import BottomSheet from './BottomSheet';
import Icon from './Icon';
import {
  AGES, NO_FILTER, PLAYERS, filterGames, kindsOf,
} from '../utils/gameFilters';
import { useT } from '../i18n';

const KIND_LABEL = { borrow: 'games.kindBorrow', digital: 'games.kindDigital', escape: 'games.kindEscape' };

export default function GameFilterBar({ games, filters, onChange }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const who = useRef(null);
  const search = useRef(null);
  const {
    age, players, kind, q,
  } = filters;
  const count = filterGames(games, filters).length;
  const chosen = [
    players !== null && (players === 6 ? t('games.sixPlayers') : t('games.nPlayers', { n: players })),
    age !== null && t('games.fromAge', { n: age }),
    kind !== 'all' && t(KIND_LABEL[kind]),
  ].filter(Boolean);
  const on = chosen.length > 0;
  const clearWho = () => onChange({ ...NO_FILTER, q });
  const kinds = kindsOf(games);

  /** A choice of the sheet: a second tap removes it, one that would leave no game is dimmed, never blocked. */
  const option = (key, value, text, className = '') => {
    const pressed = filters[key] === value;
    const empty = !pressed && !filterGames(games, { ...filters, [key]: value }).length;
    return (
      <button
        key={value}
        type="button"
        className={`${className}${empty ? ' zero' : ''}`}
        aria-pressed={pressed}
        onClick={() => onChange({ ...filters, [key]: pressed ? NO_FILTER[key] : value })}
      >
        {text}
      </button>
    );
  };

  const group = (id, title, className, children) => (
    <>
      <h3 id={id} className="gq">{title}</h3>
      <div className={className} role="group" aria-labelledby={id}>{children}</div>
    </>
  );

  return (
    <>
      <div className="gask">
        <div className={`gbar${on ? ' on' : ''}`}>
          <label className="search">
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              value={q}
              onChange={(e) => onChange({ ...filters, q: e.target.value })}
              placeholder={t('games.search')}
              aria-label={t('games.search')}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              enterKeyHint="search"
            />
            {q ? <button type="button" className="x" aria-label={t('games.searchClear')} onClick={() => { onChange({ ...filters, q: '' }); search.current.focus(); }}><Icon name="x" /></button> : null}
          </label>
          <button ref={who} type="button" className="gwho" aria-haspopup="dialog" onClick={() => setAsking(true)}>
            <b>{on ? chosen[0] : t('games.who')}</b>
            <small>{on ? chosen.slice(1).join(' · ') || t('games.whoEdit') : t('games.whoSub')}</small>
          </button>
          {on ? <button type="button" className="gclear" aria-label={t('games.clearWho')} onClick={() => { clearWho(); who.current.focus(); }}><Icon name="x" /></button> : null}
        </div>
      </div>
      <BottomSheet open={asking} onClose={() => setAsking(false)} label={t('games.sheet')}>
        <p className="ghint">{t('games.whoHint')}</p>
        {group('games-players', t('games.askPlayers'), 'gopts', PLAYERS.map((n) => option('players', n, n === 6 ? t('games.sixPlus') : n)))}
        {group('games-age', t('games.askAge'), 'gopts', AGES.map((n) => option('age', n, n === 14 ? t('games.teen') : n)))}
        {kinds.length ? group('games-kind', t('games.askKind'), 'gkinds', kinds.map((k) => option('kind', k, t(KIND_LABEL[k]), 'chip'))) : null}
        <div className="gfoot">
          <button type="button" className="btn text" disabled={!on} onClick={clearWho}>{t('games.reset')}</button>
          {/* The sheet's own close button plays its leaving motion; this one only has to close. */}
          <button type="button" className="btn" disabled={!count} onClick={() => setAsking(false)}>{count ? t('games.show', { n: count }) : t('games.noGame')}</button>
        </div>
      </BottomSheet>
    </>
  );
}
