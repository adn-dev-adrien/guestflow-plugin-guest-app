// specs/guest-app/guest-app-game-library.md rules 15-19 — the home's « Ludothèque » line and its lists.
import React from 'react';
import {
  act, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import GameLoansHomeLine from '../GameLoansHomeLine';
import { renderWith } from './evChargingFixtures';
import { loan, view } from './gameLoanFixtures';

vi.mock('../guestAppApi', () => ({ default: { getGameLoans: vi.fn(), gameLoanAction: vi.fn(), giveGames: vi.fn() } }));

const line = () => screen.findByRole('region', { name: 'Ludothèque' });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

it('nothing is drawn while the library is not available', async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view({ available: false }));
  renderWith(<GameLoansHomeLine />);
  await waitFor(() => expect(guestAppApi.getGameLoans).toHaveBeenCalled());
  await act(async () => {});
  expect(screen.queryByRole('region', { name: 'Ludothèque' })).toBeNull();
});

it('« Remis » acts once on a double touch, says the server’s message and « Annuler » undoes', async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view());
  let done;
  guestAppApi.gameLoanAction.mockReturnValueOnce(new Promise((resolve) => { done = resolve; }));
  renderWith(<GameLoansHomeLine />);
  expect(await line()).toHaveTextContent('Jean Martin · Le Gîte · réservé à 14 h 02');
  await userEvent.dblClick(screen.getByRole('button', { name: 'Remis' }));
  expect(guestAppApi.gameLoanAction.mock.calls).toEqual([[11, 'hand']]);
  guestAppApi.gameLoanAction.mockResolvedValue({ view: view(), message: 'Réservation rétablie.', undoId: null });
  await act(async () => done({ view: view({ summary: '1 chez les clients', toHand: [], out: [loan()] }), message: 'Remis.', undoId: 11 }));
  expect(screen.getByRole('list', { name: 'Chez les clients' })).toBeInTheDocument();
  await userEvent.click(within(screen.getByText('Remis.').closest('[role="alert"]')).getByRole('button', { name: 'Annuler' }));
  expect(guestAppApi.gameLoanAction).toHaveBeenLastCalledWith(11, 'undo');
  expect(await screen.findByText('Réservation rétablie.')).toBeInTheDocument();
});

it('a refusal shows the server’s sentence and the view is read again', async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view());
  guestAppApi.gameLoanAction.mockRejectedValue(new Error('Ce prêt a déjà changé.'));
  renderWith(<GameLoansHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Remis' }));
  expect(await screen.findByText('Ce prêt a déjà changé.')).toBeInTheDocument();
  expect(guestAppApi.getGameLoans).toHaveBeenCalledTimes(2);
});

it('a missing loan is badged, and « Retirer du stock » waits for the confirmation', async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view({ toHand: [], out: [loan({ missing: true, canScrap: true })] }));
  guestAppApi.gameLoanAction.mockResolvedValue({ view: view({ toHand: [] }), message: 'Retiré.', undoId: null });
  renderWith(<GameLoansHomeLine />);
  expect(await line()).toHaveTextContent('Non rendu');
  await userEvent.click(screen.getByRole('button', { name: 'Retirer du stock' }));
  expect(guestAppApi.gameLoanAction).not.toHaveBeenCalled();
  const ask = await screen.findByRole('dialog', { name: 'Retirer du stock ?' });
  await userEvent.click(within(ask).getByRole('button', { name: 'Retirer du stock' }));
  expect(guestAppApi.gameLoanAction).toHaveBeenCalledWith(11, 'scrap');
});

it('a guest’s request appears at the next poll', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  guestAppApi.getGameLoans.mockResolvedValueOnce(view({ toHand: [] })).mockResolvedValue(view());
  renderWith(<GameLoansHomeLine />);
  await line();
  expect(screen.queryByRole('button', { name: 'Remis' })).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(screen.getByRole('button', { name: 'Remis' })).toBeInTheDocument();
});

it('rule 24: a loan answered in the departure SAS moves here at once', async () => {
  guestAppApi.getGameLoans.mockResolvedValue(view());
  renderWith(<GameLoansHomeLine />);
  await screen.findByRole('region', { name: 'Ludothèque' });
  const before = guestAppApi.getGameLoans.mock.calls.length;
  window.dispatchEvent(new Event('guest-app:games-moved'));
  await waitFor(() => expect(guestAppApi.getGameLoans.mock.calls.length).toBe(before + 1));
});
