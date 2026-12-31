// specs/guest-app/guest-app-game-library.md rules 16, 38 — « Donner un jeu »: two touches, a third for a paid game not ordered.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import GameLoansHomeLine from '../GameLoansHomeLine';
import { renderWith } from './evChargingFixtures';
import { jean, view } from './gameLoanFixtures';

vi.mock('../guestAppApi', () => ({ default: { getGameLoans: vi.fn(), gameLoanAction: vi.fn(), giveGame: vi.fn() } }));

const open = async (over) => {
  guestAppApi.getGameLoans.mockResolvedValue(view(over));
  renderWith(<GameLoansHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Donner un jeu' }));
};
const pick = (name) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.giveGame.mockResolvedValue({ view: view(), message: 'Uno est chez Jean Martin.', undoId: 12 });
});

it('the game, the guest: given, the dialog closes', async () => {
  await open();
  await pick(/Uno/);
  await pick(/Jean Martin/);
  expect(guestAppApi.giveGame).toHaveBeenCalledWith({ gameId: 1, reservationId: 7 });
  expect(await screen.findByText('Uno est chez Jean Martin.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('searches without accents or case; a game with no free copy is disabled', async () => {
  await open();
  expect(screen.getByRole('button', { name: /Mölkky/ })).toHaveAttribute('aria-disabled', 'true');
  await userEvent.type(screen.getByRole('searchbox', { name: 'Chercher un jeu' }), 'ENIGME au cha');
  expect(screen.getByRole('button', { name: /Énigme/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Uno/ })).toBeNull();
});

it.each([['Ajouter 4,00 € à la note', 'note'], ['Offrir', 'free']])('a paid game not ordered: « %s »', async (label, billing) => {
  await open();
  await pick(/Énigme/);
  await pick(/Jean Martin/);
  expect(guestAppApi.giveGame).not.toHaveBeenCalled();
  await pick(label);
  expect(guestAppApi.giveGame).toHaveBeenCalledWith({ gameId: 2, reservationId: 7, billing });
});

it('a paid game already ordered asks nothing', async () => {
  await open({ stays: [{ ...jean, orderedGameIds: [2] }] });
  await pick(/Énigme/);
  await pick(/Jean Martin/);
  expect(guestAppApi.giveGame).toHaveBeenCalledWith({ gameId: 2, reservationId: 7 });
});

it('a guest gone meanwhile: the sentence in the dialog, the view read again', async () => {
  guestAppApi.giveGame.mockRejectedValue(new Error('Ce séjour n’est plus sur place.'));
  await open();
  await pick(/Uno/);
  await pick(/Jean Martin/);
  expect(await screen.findByText('Ce séjour n’est plus sur place.')).toBeInTheDocument();
  expect(screen.getByRole('dialog', { name: 'Donner un jeu' })).toBeInTheDocument();
  expect(guestAppApi.getGameLoans).toHaveBeenCalledTimes(2);
});
