// specs/guest-app/guest-app-game-library.md rules 16, 41, 42 — « Donner des jeux »: the games ticked, then the guest.
import React from 'react';
import {
  act, screen, waitFor, within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import GameLoansHomeLine from '../GameLoansHomeLine';
import { GAMES_MOVED } from '../gamesMoved';
import { renderWith } from './evChargingFixtures';
import {
  escape, jean, slowFingers, taken, uno, view,
} from './gameLoanFixtures';

vi.mock('../guestAppApi', () => ({
  default: {
    getGameLoans: vi.fn(), gameLoanAction: vi.fn(), giveGames: vi.fn(), undoGameLoans: vi.fn(),
  },
}));

const open = async (over) => {
  guestAppApi.getGameLoans.mockResolvedValue(view(over));
  renderWith(<GameLoansHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Donner des jeux' }));
};
const box = (name) => screen.getByRole('checkbox', { name });
const tick = (name) => userEvent.click(box(name));
const press = (name) => userEvent.click(screen.getByRole('button', { name }));
const search = () => screen.getByRole('searchbox', { name: 'Chercher un jeu' });
const refused = (message, extra) => Object.assign(new Error(message), extra);
const poll = async (next) => {
  guestAppApi.getGameLoans.mockResolvedValue(view(next));
  await act(async () => { window.dispatchEvent(new Event(GAMES_MOVED)); });
};

let clock;
beforeEach(() => {
  vi.clearAllMocks();
  clock = slowFingers();
  guestAppApi.giveGames.mockResolvedValue({ view: view(), message: '2 jeux remis à Jean Martin.', undoIds: [12, 13] });
});

afterEach(() => clock.mockRestore());

it('rule 41: games ticked, then the guest: one call, the dialog closes', async () => {
  await open();
  expect(screen.getByRole('dialog', { name: 'Donner des jeux' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Choisir le client' })).toBeDisabled();
  await tick(/Uno/);
  expect(screen.getByRole('button', { name: 'Choisir le client · 1 jeu' })).toBeEnabled();
  await tick(/Énigme/);
  expect(box(/Énigme/)).toHaveAttribute('aria-checked', 'true');
  expect(box(/Énigme/)).toHaveTextContent('1 sur 1 disponible · 4,00 €');
  await press('Choisir le client · 2 jeux');
  expect(within(screen.getByRole('list', { name: 'Jeux choisis' })).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Uno', 'Énigme au château4,00 €']);
  await press(/Jean Martin/);
  expect(guestAppApi.giveGames).toHaveBeenCalledWith({ gameIds: [1, 2], reservationId: 7 });
  expect(await screen.findByText('2 jeux remis à Jean Martin.')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('rule 41: a search never unticks, and « Changer les jeux » goes back with the ticks kept', async () => {
  await open();
  await tick(/Uno/);
  await userEvent.type(search(), 'ENIGME au cha');
  expect(screen.queryByRole('checkbox', { name: /Uno/ })).toBeNull();
  await tick(/Énigme/);
  await userEvent.clear(search());
  expect(box(/Uno/)).toHaveAttribute('aria-checked', 'true');
  await press('Choisir le client · 2 jeux');
  await press('Changer les jeux');
  expect([box(/Uno/), box(/Énigme/)].map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'true']);
});

it('rule 41: the keyboard ticks a row; a game with no free copy is disabled', async () => {
  await open();
  expect(box(/Mölkky/)).toHaveAttribute('aria-disabled', 'true');
  box(/Uno/).focus();
  await userEvent.keyboard(' ');
  expect(box(/Uno/)).toHaveAttribute('aria-checked', 'true');
});

it('rule 41: a ticked game that runs out can still be unticked', async () => {
  await open();
  await tick(/Uno/);
  await poll({ games: [{ ...uno, free: 0, freeLabel: '0 sur 2 disponible' }, taken] });
  expect(screen.getByRole('button', { name: 'Choisir le client · 1 jeu' })).toBeEnabled();
  expect(box(/Uno/)).not.toHaveAttribute('aria-disabled');
  await tick(/Uno/);
  expect(box(/Uno/)).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('button', { name: 'Choisir le client' })).toBeDisabled();
});

it('rule 42: the game refused is unticked, the sentence shown, the others kept', async () => {
  guestAppApi.giveGames.mockRejectedValueOnce(refused('« Uno » : plus d’exemplaire libre.', { code: 'GAME_TAKEN', gameId: 1 }));
  await open({ games: [uno, escape] });
  await tick(/Uno/);
  await tick(/Énigme/);
  await press('Choisir le client · 2 jeux');
  await press(/Jean Martin/);
  expect(await screen.findByText('« Uno » : plus d’exemplaire libre.')).toBeInTheDocument();
  expect([box(/Uno/), box(/Énigme/)].map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'true']);
  expect(screen.getByRole('button', { name: 'Choisir le client · 1 jeu' })).toBeInTheDocument();
  expect(guestAppApi.getGameLoans).toHaveBeenCalledTimes(2);
});

it('rule 42: a refusal about the stay keeps every game ticked', async () => {
  guestAppApi.giveGames.mockRejectedValue(refused('Ce voyageur n’est pas sur place.', { code: 'STAY_NOT_IN_RESIDENCE' }));
  await open({ stays: [jean] });
  await tick(/Uno/);
  await press('Choisir le client · 1 jeu');
  await press(/Jean Martin/);
  expect(await screen.findByText('Ce voyageur n’est pas sur place.')).toBeInTheDocument();
  await press('Changer les jeux');
  expect(box(/Uno/)).toHaveAttribute('aria-checked', 'true');
});

it('rule 42: a ticked game gone from the view stays in the gift, for the server to refuse it by its name', async () => {
  guestAppApi.giveGames.mockRejectedValueOnce(refused('« Énigme au château » : ce jeu n’est plus proposé.', { code: 'GAME_NOT_FOUND', gameId: 2 }));
  await open();
  await tick(/Uno/);
  await tick(/Énigme/);
  await poll({ games: [uno, taken] });
  expect(box(/Énigme/)).toHaveTextContent('Plus proposé');
  await press('Choisir le client · 2 jeux');
  await press(/Jean Martin/);
  expect(guestAppApi.giveGames).toHaveBeenCalledWith({ gameIds: [1, 2], reservationId: 7 });
  expect(await screen.findByText('« Énigme au château » : ce jeu n’est plus proposé.')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: /Énigme/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Choisir le client · 1 jeu' })).toBeEnabled();
});

it('rule 41: the second tap of a double tap on « Choisir le client » does not close the dialog', async () => {
  await open();
  await tick(/Uno/);
  clock.mockRestore();
  await press('Choisir le client · 1 jeu');
  await press('Annuler');
  expect(screen.getByRole('list', { name: 'Jeux choisis' })).toHaveTextContent('Uno');
});
