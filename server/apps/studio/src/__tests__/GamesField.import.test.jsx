// specs/guest-app/guest-app-game-library.md rules 28-30 — import and export of the recipe.
import { expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../services/api';
import {
  game, gamesScreen, renderGames, row, type,
} from './gamesFixtures';

const zip = () => new File(['x'], 'jeux.zip', { type: 'application/zip' });
const choose = () => fireEvent.change(document.querySelector('input[accept=".zip,application/zip"]'), { target: { files: [zip()] } });

it('imports drafts, reads the screen again and opens the first one', async () => {
  const imported = game({ id: 9, name: { fr: 'Dames', en: '' }, published: false });
  vi.spyOn(api, 'importGames').mockResolvedValue({ games: [{ id: 9, name: 'Dames' }] });
  const { load } = renderGames([game()]);
  await row('Les petits chevaux');
  load.mockResolvedValue(gamesScreen([game(), imported]));
  choose();
  expect(await screen.findByRole('region', { name: 'Dames' })).toBeInTheDocument();
  expect(screen.getByText(/Jeu importé en brouillon/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Exporter' })).toHaveAttribute('href', '/api/guest-app/games/recipe');
});

it('lists the refusals', async () => {
  vi.spyOn(api, 'importGames').mockRejectedValue(Object.assign(new Error('Refus'), { errors: [{ path: 'games.0.name', message: 'Ce nom existe déjà.' }] }));
  renderGames([game()]);
  await row('Les petits chevaux');
  choose();
  expect(await screen.findByText('games.0.name : Ce nom existe déjà.')).toBeInTheDocument();
});

it('waits for the draft to be saved', async () => {
  renderGames([game()]);
  await userEvent.click(await row('Les petits chevaux'));
  type('Durée', '1 h');
  expect(screen.getByRole('button', { name: 'Importer' })).toBeDisabled();
});
