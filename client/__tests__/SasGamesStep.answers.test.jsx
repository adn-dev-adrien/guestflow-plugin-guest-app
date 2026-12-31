// specs/guest-app/guest-app-game-library.md rules 22-24 — « Jeux à rendre » in the departure SAS.
import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestApp from '../index';
import guestAppApi from '../guestAppApi';
import SasGamesStep from '../SasGamesStep';
import { renderWith } from './evChargingFixtures';

vi.mock('../guestAppApi', () => ({ default: { gameLoanAction: vi.fn() } }));

const game = (over = {}) => ({
  id: 11, name: 'Uno', photo: null, sinceLabel: 'depuis hier', answer: null, replacementLabel: null, billed: null, ...over,
});
const onRefresh = vi.fn();
const draw = (over) => renderWith(<SasGamesStep data={{ games: [game(over)] }} onRefresh={onRefresh} />);
const press = (name) => userEvent.click(screen.getByRole('button', { name }));
const reminder = () => screen.queryByText('Répondre pour chaque jeu avant de valider le départ.');

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.gameLoanAction.mockResolvedValue({});
});

it('the step shows only while the stay holds a game', () => {
  const step = guestApp.contributes['sas.departure.steps'].find((s) => s.key === 'games');
  expect(step.isShown({ games: null })).toBe(false);
  expect(step.isShown(undefined)).toBe(false);
  expect(step.isShown({ games: [game({ answer: 'returned' })] })).toBe(true);
});

it('« Rendu » is written at once and the SAS data is read again', async () => {
  draw();
  expect(reminder()).toBeInTheDocument();
  await press('Rendu');
  expect(guestAppApi.gameLoanAction).toHaveBeenCalledWith(11, 'return', undefined);
  expect(onRefresh).toHaveBeenCalled();
});

it('« Pas rendu » without a replacement price is written at once', async () => {
  draw();
  await press('Pas rendu');
  expect(guestAppApi.gameLoanAction).toHaveBeenCalledWith(11, 'missing', undefined);
});

it.each([['Ne pas facturer', false], ['Ajouter à la note', true]])('with a price, nothing is written before « %s »', async (label, bill) => {
  draw({ replacementLabel: '25,00 €' });
  await press('Pas rendu');
  expect(guestAppApi.gameLoanAction).not.toHaveBeenCalled();
  expect(screen.getByText('Prix de remplacement : 25,00 €')).toBeInTheDocument();
  await press(label);
  expect(guestAppApi.gameLoanAction).toHaveBeenCalledWith(11, 'missing', { bill });
});

it('an answered game asks nothing more', () => {
  draw({ answer: 'missing', replacementLabel: '25,00 €', billed: true });
  expect(screen.getByRole('button', { name: 'Ajouter à la note' })).toHaveAttribute('aria-pressed', 'true');
  expect(reminder()).toBeNull();
});

it('a refusal shows the server’s sentence and the data is read again', async () => {
  guestAppApi.gameLoanAction.mockRejectedValue(new Error('Le séjour est déjà réglé.'));
  draw();
  await press('Rendu');
  expect(await screen.findByText('Le séjour est déjà réglé.')).toBeInTheDocument();
  expect(onRefresh).toHaveBeenCalled();
});
