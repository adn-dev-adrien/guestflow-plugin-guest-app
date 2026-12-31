// specs/guest-app/guest-app-game-library.md rule 26 — several photos at once, reordered, the first is the cover.
import { expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { api } from '../services/api';
import * as media from '../utils/media';
import {
  game, renderGames, row, save, sent,
} from './gamesFixtures';
import { photo } from './mediaHost';

it('takes the photos dropped together, then reorders them', async () => {
  vi.spyOn(media, 'preparePhoto').mockImplementation(async (file) => file);
  let id = 20;
  vi.spyOn(api, 'op').mockImplementation(async () => { id += 1; return { media: { id, url: `/u/${id}.jpg` } }; });
  renderGames([game()]);
  await userEvent.click(await row('Les petits chevaux'));
  fireEvent.drop(screen.getByRole('button', { name: 'Ajouter des photos' }).parentElement, { dataTransfer: { files: [photo('a.jpg'), photo('b.jpg')] } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Retirer la photo 3' })).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Monter la photo 2' }));
  await userEvent.click(save());
  expect(sent()[0].mediaIds).toEqual([21, 11, 22]);
  expect(api.op.mock.calls[0].slice(1, 3)).toEqual(['games', 'upload']);
});

it('takes no more than 10', async () => {
  renderGames([game({ mediaIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })]);
  await userEvent.click(await row('Les petits chevaux'));
  expect(screen.getByRole('button', { name: 'Ajouter des photos' })).toBeDisabled();
});
