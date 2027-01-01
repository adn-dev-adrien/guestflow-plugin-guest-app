// specs/guest-app/guest-app-game-library.md rule 25 — the list of games and its counter.
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  game, gamesScreen, renderGames, row, save, sent, type,
} from './gamesFixtures';

it('shows each game in its section, with its free copies and price, then the open one', async () => {
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' }, published: false, price: 4, freeLabel: null })]);
  const first = await row('Les petits chevaux');
  const online = within(screen.getByRole('region', { name: 'En ligne' }));
  const drafts = within(screen.getByRole('region', { name: 'Brouillons' }));
  expect(online.getAllByRole('button')).toEqual([first]);
  expect(first).toHaveTextContent('1 sur 2 disponible');
  expect(drafts.getByRole('button', { name: /^Le molkky/ }).textContent).toMatch(/4,00\s€/);
  await userEvent.click(first);
  expect(screen.getByRole('region', { name: 'Les petits chevaux' })).toBeInTheDocument();
});

it('saves without the read-only values', async () => {
  renderGames([game()]);
  await userEvent.click(await row('Les petits chevaux'));
  type('Dès (ans)', '9');
  await userEvent.click(save());
  expect(Object.keys(sent()[0])).not.toEqual(expect.arrayContaining(['media']));
  expect(sent()[0].committed).toBeUndefined();
});

it('keeps a new game open once saved, at its alphabetical place', async () => {
  const saved = vi.fn(async () => ({ screen: gamesScreen([game({ id: 9, name: { fr: 'Awalé', en: '' } }), game()]), instance: {} }));
  renderGames([game()], { save: saved });
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter un jeu' }));
  fireEvent.change(screen.getAllByLabelText(/^Français/)[0], { target: { value: 'Awalé ' } });
  await userEvent.click(save());
  expect(await row('Awalé')).toHaveAttribute('aria-current', 'true');
  fireEvent.change(screen.getAllByLabelText(/^Français/)[0], { target: { value: 'Awalé géant' } });
  expect(screen.getByRole('region', { name: 'Awalé géant' })).toBeInTheDocument();
});

it('opens no other game when a new one of the same name is cancelled', async () => {
  renderGames([game()]);
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter un jeu' }));
  fireEvent.change(screen.getAllByLabelText(/^Français/)[0], { target: { value: 'Les petits chevaux' } });
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(screen.queryByRole('region', { name: 'Les petits chevaux' })).toBeNull();
});

it('says « Aucun jeu » and adds the first one', async () => {
  renderGames([]);
  expect(await screen.findByText('Aucun jeu')).toBeInTheDocument();
  await userEvent.click(screen.getAllByRole('button', { name: 'Ajouter un jeu' })[0]);
  expect(within(screen.getByRole('region', { name: 'Nouveau jeu' })).getByRole('button', { name: 'Brouillon' })).toHaveAttribute('aria-pressed', 'true');
});

it('counts the games and those of each section, which follow the draft', async () => {
  const counts = () => screen.getAllByText(/^(\d+ jeux?|En ligne · \d+|Brouillons · \d+)$/).map((e) => e.textContent);
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' }, published: false })]);
  await userEvent.click(await row('Le molkky'));
  expect(counts()).toEqual(['2 jeux', 'En ligne · 1', 'Brouillons · 1']);
  await userEvent.click(within(screen.getByRole('region', { name: 'Le molkky' })).getByRole('button', { name: 'En ligne' }));
  expect(counts()).toEqual(['2 jeux', 'En ligne · 2', 'Brouillons · 0']);
  await userEvent.click(screen.getByRole('button', { name: 'Retirer ce jeu' }));
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Retirer/ }));
  expect(counts()).toEqual(['1 jeu', 'En ligne · 1', 'Brouillons · 0']);
});
