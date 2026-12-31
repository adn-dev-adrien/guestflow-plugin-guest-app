// specs/guest-app/guest-app-game-library.md rules 20, 25 — editing a game: the bar saves, a game with a copy out cannot be removed.
import { expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  game, renderGames, row, save, sent, type,
} from './gamesFixtures';

it('keeps the edits in the draft until « Enregistrer », and the game stays open', async () => {
  const { save: put } = renderGames([]);
  await screen.findByText('Aucun jeu');
  await userEvent.click(screen.getAllByRole('button', { name: 'Ajouter un jeu' })[0]);
  fireEvent.change(screen.getAllByLabelText(/^Français/)[0], { target: { value: 'Dames' } });
  type('Jusqu’à (facultatif)', '12');
  expect(put).not.toHaveBeenCalled();
  await userEvent.click(save());
  expect(sent()[0]).toMatchObject({ id: null, name: { fr: 'Dames' }, maxAge: 12, published: false });
  expect(sent()[0].key).toBeUndefined();
});

it('forgets what was typed on « Annuler »', async () => {
  renderGames([game()]);
  await userEvent.click(await row('Les petits chevaux'));
  type('Dès (ans)', '9');
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  expect(screen.getByLabelText('Dès (ans)')).toHaveValue('5');
});

it('removes a game after a confirmation', async () => {
  renderGames([game()]);
  await userEvent.click(await row('Les petits chevaux'));
  await userEvent.click(screen.getByRole('button', { name: 'Retirer ce jeu' }));
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retirer' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Enregistrer' }));
  expect(screen.queryByText('Les petits chevaux')).toBeNull();
  expect(sent()).toEqual([expect.objectContaining({ removed: true })]);
});

it('cannot remove a game with a copy out', async () => {
  renderGames([game({ committed: 1 })]);
  await userEvent.click(await row('Les petits chevaux'));
  expect(screen.getByRole('button', { name: 'Retirer ce jeu' })).toBeDisabled();
});
