// specs/guest-app/guest-app-game-library.md rules 43, 44 — the one question on the paid games, and « Annuler » of the whole gift.
import React from 'react';
import {
  act, fireEvent, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import GameLoansHomeLine from '../GameLoansHomeLine';
import { renderWith } from './evChargingFixtures';
import { slowFingers, view } from './gameLoanFixtures';

vi.mock('../guestAppApi', () => ({
  default: {
    getGameLoans: vi.fn(), gameLoanAction: vi.fn(), giveGames: vi.fn(), undoGameLoans: vi.fn(),
  },
}));

const toSettle = (totalCents, totalLabel) => ({ games: [{ id: 2, name: 'Énigme au château', priceLabel: totalLabel }], totalCents, totalLabel });
const asks = (totalCents, totalLabel) => Object.assign(new Error('Choisir « Ajouter à la note » ou « Offrir ».'), { code: 'BILLING_REQUIRED', toSettle: toSettle(totalCents, totalLabel) });
const given = (over = {}) => ({
  view: view(), message: '2 jeux remis à Jean Martin.', undoIds: [12, 13], ...over,
});
const press = (name) => userEvent.click(screen.getByRole('button', { name }));
const toGuest = async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view());
  renderWith(<GameLoansHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Donner des jeux' }));
  await userEvent.click(screen.getByRole('checkbox', { name: /Uno/ }));
  await userEvent.click(screen.getByRole('checkbox', { name: /Énigme/ }));
  await press('Choisir le client · 2 jeux');
  await press(/Jean Martin/);
};
const body = { gameIds: [1, 2], reservationId: 7 };

let clock;
beforeEach(() => { vi.clearAllMocks(); clock = slowFingers(); });
afterEach(() => clock.mockRestore());

it.each([
  ['Ajouter 4,00 € à la note', { billing: 'note', acceptedTotalCents: 400 }],
  ['Offrir', { billing: 'free' }],
])('rule 43: the server asks, « %s » answers for all', async (label, answer) => {
  guestAppApi.giveGames.mockRejectedValueOnce(asks(400, '4,00 €')).mockResolvedValue(given());
  await toGuest();
  expect(guestAppApi.giveGames).toHaveBeenCalledWith(body);
  expect(await screen.findByText('1 jeu payant pour Jean Martin.')).toBeInTheDocument();
  expect(screen.getByRole('list', { name: 'Jeux payants' })).toHaveTextContent('Énigme au château');
  expect(screen.queryByText(/Le total a changé/)).toBeNull();
  await press(label);
  expect(guestAppApi.giveGames).toHaveBeenLastCalledWith({ ...body, ...answer });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('rule 43: a total changed meanwhile asks again and says so', async () => {
  guestAppApi.giveGames.mockRejectedValueOnce(asks(400, '4,00 €')).mockRejectedValueOnce(asks(500, '5,00 €')).mockResolvedValue(given());
  await toGuest();
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter 4,00 € à la note' }));
  expect(await screen.findByText('Le total a changé : voici le nouveau.')).toBeInTheDocument();
  await press('Ajouter 5,00 € à la note');
  expect(guestAppApi.giveGames).toHaveBeenLastCalledWith({ ...body, billing: 'note', acceptedTotalCents: 500 });
});

it('rule 43: from the question, back to the guest and to the games, ticks kept', async () => {
  guestAppApi.giveGames.mockRejectedValue(asks(400, '4,00 €'));
  await toGuest();
  await userEvent.click(await screen.findByRole('button', { name: 'Changer de client' }));
  await press('Changer les jeux');
  expect(screen.getByRole('checkbox', { name: /Énigme/ })).toHaveAttribute('aria-checked', 'true');
  expect(guestAppApi.giveGames).toHaveBeenCalledTimes(1);
});

it('rule 44: « Annuler » of the toast takes back the whole gift', async () => {
  let done;
  guestAppApi.giveGames.mockReturnValue(new Promise((resolve) => { done = resolve; }));
  guestAppApi.undoGameLoans.mockResolvedValue({ view: view(), message: 'Don annulé.' });
  await toGuest();
  await act(async () => done(given()));
  const toast = (await screen.findByText('2 jeux remis à Jean Martin.')).closest('[role="alert"]');
  await userEvent.click(within(toast).getByRole('button', { name: 'Annuler' }));
  expect(guestAppApi.undoGameLoans).toHaveBeenCalledWith([12, 13]);
  expect(await screen.findByText('Don annulé.')).toBeInTheDocument();
});

it('rule 44: a gift that changed nothing offers no « Annuler »', async () => {
  guestAppApi.giveGames.mockResolvedValue(given({ message: 'Uno remis à Jean Martin.', undoIds: [] }));
  await toGuest();
  const toast = (await screen.findByText('Uno remis à Jean Martin.')).closest('[role="alert"]');
  expect(within(toast).queryByRole('button', { name: 'Annuler' })).toBeNull();
});

it('rule 41: a second touch before the answer gives once', async () => {
  guestAppApi.giveGames.mockReturnValue(new Promise(() => {}));
  await toGuest();
  fireEvent.click(screen.getByRole('button', { name: /Jean Martin/ }));
  expect(guestAppApi.giveGames).toHaveBeenCalledTimes(1);
});

it('rule 43: the second tap of a double tap on the guest answers nothing for the paid games', async () => {
  guestAppApi.giveGames.mockRejectedValueOnce(asks(400, '4,00 €')).mockResolvedValue(given());
  await toGuest();
  const offer = await screen.findByRole('button', { name: 'Offrir' });
  clock.mockRestore();
  // The question was drawn on the fake clock, which is ahead: a tap now reads as an immediate one.
  await userEvent.click(offer);
  expect(guestAppApi.giveGames).toHaveBeenCalledTimes(1);
});
