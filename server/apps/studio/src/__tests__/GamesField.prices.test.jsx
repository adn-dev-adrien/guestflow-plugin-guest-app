// specs/guest-app/guest-app-game-library.md rules 1, 32 — prices typed with a comma or a point, empty is free.
import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  game, renderGames, row, save, sent, type,
} from './gamesFixtures';

const PRICE = /^Prix pour le client/;
const REPLACEMENT = /^Prix de remplacement/;

it.each([['3,50', 3.5], ['3.5', 3.5], ['', null], ['gratis', 'gratis']])('sends « %s » as %s', async (typed, expected) => {
  renderGames([game({ price: 4 })]);
  await userEvent.click(await row('Les petits chevaux'));
  type(PRICE, typed);
  await userEvent.click(save());
  expect(sent()[0].price).toBe(expected);
});

it('asks a replacement price only for a game with copies', async () => {
  renderGames([game({ replacementPrice: 25 })]);
  await userEvent.click(await row('Les petits chevaux'));
  expect(screen.getByLabelText(REPLACEMENT)).toHaveValue('25');
  type('Exemplaires à emprunter', '0');
  expect(screen.queryByLabelText(REPLACEMENT)).toBeNull();
});
