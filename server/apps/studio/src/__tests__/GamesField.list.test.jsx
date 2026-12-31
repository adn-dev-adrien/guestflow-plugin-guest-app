// specs/guest-app/guest-app-game-library.md rule 25 — the list of games and its order.
import { expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  game, renderGames, row, save, sent,
} from './gamesFixtures';

it('shows each game with its state, free copies and price, then the open one', async () => {
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' }, published: false, price: 4, freeLabel: null })]);
  const first = await row('Les petits chevaux');
  expect(first).toHaveTextContent('En ligne · 1 sur 2 disponible');
  expect((await row('Le molkky')).textContent).toMatch(/Brouillon · 4,00\s€/);
  await userEvent.click(first);
  expect(screen.getByRole('region', { name: 'Les petits chevaux' })).toBeInTheDocument();
});

it('reorders from the keyboard and saves the new order, without the read-only values', async () => {
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' } })]);
  await userEvent.click(await row('Les petits chevaux'));
  await userEvent.click(screen.getByRole('button', { name: 'Descendre Les petits chevaux' }));
  await userEvent.click(save());
  expect(sent().map((g) => g.id)).toEqual([2, 1]);
  expect(Object.keys(sent()[0])).not.toEqual(expect.arrayContaining(['media']));
  expect(sent()[0].committed).toBeUndefined();
});

it('says « Aucun jeu » and adds the first one', async () => {
  renderGames([]);
  expect(await screen.findByText('Aucun jeu')).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole('button', { name: 'Ajouter un jeu' })[0]);
  expect(within(screen.getByRole('region', { name: 'Nouveau jeu' })).getByRole('button', { name: 'Brouillon' })).toHaveAttribute('aria-pressed', 'true');
});
