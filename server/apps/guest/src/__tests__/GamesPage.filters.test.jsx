// specs/guest-app/guest-app-game-library.md rules 6-7 — the filters, the bounds of an age range, their combination, the empty result.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filterGames, kindsOf } from '../utils/gameFilters';
import { card, game, library, openGames } from './gameFixtures';

afterEach(() => vi.unstubAllGlobals());

const ids = (games, filters) => filterGames(games, { age: null, players: null, kind: 'all', ...filters }).map((g) => g.id);

describe('filterGames', () => {
  const games = [
    game({ id: 1, minAge: 6, maxAge: 10, minPlayers: 2, maxPlayers: 4, kind: 'board' }),
    game({ id: 2, minAge: 3, maxAge: null, minPlayers: 1, maxPlayers: 8 }),
    game({ id: 3, minAge: 10, maxAge: 14, minPlayers: 8, maxPlayers: 20, kind: 'escape' }),
    game({ id: 4, minAge: 8, maxAge: null, borrowable: false, kind: 'digital' }),
  ];

  it('an age matches inside the range, both bounds included', () => {
    expect(ids(games, { age: 5 })).toEqual([2]);
    expect(ids(games, { age: 6 })).toEqual([1, 2]);
    expect(ids(games, { age: 10 })).toEqual([1, 2, 3, 4]);
    expect(ids(games, { age: 11 })).toEqual([2, 3, 4]);
  });

  it('14 and over matches every game without a maximum below 14', () => {
    expect(ids(games, { age: 14 })).toEqual([2, 3, 4]);
  });

  it('players fit between the two bounds, 6 standing for six and more', () => {
    expect(ids(games, { players: 1 })).toEqual([2]);
    expect(ids(games, { players: 4 })).toEqual([1, 2, 4]);
    expect(ids(games, { players: 6 })).toEqual([2, 3, 4]);
  });

  it('« to borrow » leaves escape games out; the filters combine', () => {
    expect(ids(games, { kind: 'borrow' })).toEqual([1, 2]);
    expect(ids(games, { kind: 'escape' })).toEqual([3]);
    expect(ids(games, { kind: 'borrow', age: 5, players: 2 })).toEqual([2]);
  });

  it('the name matches whatever its accents and case', () => {
    const named = [game({ id: 1, name: 'Mölkky' }), game({ id: 2, name: 'Échecs' })];
    expect(ids(named, { q: ' MOLK ' })).toEqual([1]);
    expect(ids(named, { q: 'echec' })).toEqual([2]);
    expect(ids(named, { q: 'dames' })).toEqual([]);
  });

  it('a type is a choice only with a phone or escape game listed, and only the types a game answers', () => {
    expect(kindsOf(games.slice(0, 2))).toEqual([]);
    expect(kindsOf(games)).toEqual(['borrow', 'digital', 'escape']);
    expect(kindsOf([games[0], games[2]])).toEqual(['borrow', 'escape']);
  });
});

describe('« Ludothèque » page', () => {
  it('the home tile leads to the page', async () => {
    openGames();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Retour' }));
    await user.click(await screen.findByRole('button', { name: 'Ludothèque' }));
    expect(await screen.findByRole('heading', { name: 'Ludothèque' })).toBeInTheDocument();
  });
});
