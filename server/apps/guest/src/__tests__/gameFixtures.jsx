// Fixtures of the « Ludothèque » suites: the body of `GET /games` as the server shapes it. Not a test file.
import { screen } from '@testing-library/react';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

export const ME_GAMES = { ...ME_STAY, tiles: [...ME_STAY.tiles, { key: 'games', label: 'Ludothèque', order: 4 }] };

export const game = (over = {}) => ({
  id: 1, name: 'Mölkky', html: '<p>Des quilles en bois.</p>', photos: ['/uploads/a.jpg'], kind: 'outdoor', minAge: 6, maxAge: null, agesLabel: 'Dès 6 ans',
  minPlayers: 2, maxPlayers: 12, playersLabel: '2 à 12', durationLabel: '30 min', borrowable: true, playable: false, url: null, priceLabel: null, badgeLabel: null,
  ordered: false, state: 'available', stateLabel: 'Disponible', noteLabel: null, loanId: null, cancellable: false, action: 'reserve', ...over,
});

export const paid = (over = {}) => game({ priceLabel: '4,00 €', badgeLabel: '4 €', action: 'order', ...over });

export const library = (games = [game()], over = {}) => ({
  pickupPlace: 'Au bâtiment d’accueil', canOrder: true, closedLabel: null, limitLabel: null, cardAvailable: true, games, mine: [], ...over,
});

export function openGames(routes = {}) {
  const stubbed = stubApi(baseRoutes({ 'GET /me': ME_GAMES, 'GET /games': library(), ...routes }));
  renderApp('/ludotheque');
  return stubbed;
}

export const card = (name) => screen.queryByRole('button', { name: new RegExp(name) });
