// specs/guest-app/guest-app-game-library.md rule 26 — a refusal shows on its field, on the game concerned.
import { expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  game, renderGames, row, save, type,
} from './gamesFixtures';

it('opens the game refused, shows the sentence on its field and focuses it', async () => {
  const refused = vi.fn(async () => {
    throw Object.assign(new Error('Refus'), { status: 422, errors: { 'games.1.copies': '1 exemplaire est chez un client.' } });
  });
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' } })], { save: refused });
  await userEvent.click(await row('Les petits chevaux'));
  type('Durée', '1 h');
  await userEvent.click(save());
  expect(await screen.findByText('1 exemplaire est chez un client.')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Le molkky' })).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText('Exemplaires à emprunter')).toHaveFocus());
  expect(screen.getByText('Corrigez les champs signalés.')).toBeInTheDocument();
});
