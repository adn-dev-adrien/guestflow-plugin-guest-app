// specs/guest-app/guest-app-game-library.md rule 25 — beside a long list, each game opens from its top.
import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { game, renderGames, row } from './gamesFixtures';

it('shows the next game from its top, whatever was scrolled in the one before', async () => {
  renderGames([game(), game({ id: 2, name: { fr: 'Le molkky', en: '' } })]);
  await userEvent.click(await row('Les petits chevaux'));
  const scroller = screen.getByRole('region', { name: 'Les petits chevaux' }).parentElement;
  scroller.scrollTop = 300;
  await userEvent.click(await row('Le molkky'));
  expect(screen.getByRole('region', { name: 'Le molkky' }).parentElement).toBe(scroller);
  expect(scroller.scrollTop).toBe(0);
});
