// The « Ludothèque » screen as GuestFlow describes it, drawn by the real screen over a mocked API.
import { vi } from 'vitest';
import { fireEvent, screen as view } from '@testing-library/react';
import SubjectScreen from '../components/SubjectScreen';
import { api } from '../services/api';
import {
  field, renderStudio, screen, section,
} from './studioFixtures';

export const game = (over = {}) => ({
  id: 1, name: { fr: 'Les petits chevaux', en: '' }, body: { fr: '<p>Lancer le dé.</p>', en: '' }, mediaIds: [11], kind: 'board', minAge: 5, maxAge: null,
  minPlayers: 2, maxPlayers: 4, duration: '30 min', copies: 2, url: '', price: null, replacementPrice: null, published: true,
  media: [{ id: 11, url: '/u/11.jpg' }], freeLabel: '1 sur 2 disponible', committed: 0, statusLabel: 'En ligne', ...over,
});

export const PROPS = {
  kinds: [{ key: 'board', label: 'Société' }, { key: 'outdoor', label: 'Plein air' }],
  importUrl: '/api/guest-app/games/import', exportUrl: '/api/guest-app/games/recipe', limits: { photos: 10, copies: 20, price: 500 },
};

export const gamesScreen = (games) => screen({
  key: 'games', title: 'Ludothèque', sections: [section([field({ key: 'games', type: 'games', label: null, value: games, props: PROPS })], { key: 'games' })],
});

const SUBJECT = { type: 'establishment', slug: 'etablissement', singleton: true, screens: [{ key: 'games', title: 'Ludothèque' }] };

/** Renders the screen; `save` is the mock of the bar's « Enregistrer ». */
export function renderGames(games, { save = vi.fn(async (s, k, values) => ({ screen: gamesScreen(values.games), instance: {} })) } = {}) {
  const load = vi.spyOn(api, 'screen').mockResolvedValue(gamesScreen(games));
  vi.spyOn(api, 'saveScreen').mockImplementation(save);
  renderStudio(<SubjectScreen subject={SUBJECT} instance={null} screenKey="games" onInstanceChange={() => {}} />);
  return { load, save };
}

export const row = (name) => view.findByRole('button', { name: new RegExp(`^${name}`) });
export const type = (label, text) => fireEvent.change(view.getByLabelText(label), { target: { value: text } });
export const save = () => view.getByRole('button', { name: 'Enregistrer' });
/** The body the last save sent. */
export const sent = () => api.saveScreen.mock.calls.at(-1)[2].games;
