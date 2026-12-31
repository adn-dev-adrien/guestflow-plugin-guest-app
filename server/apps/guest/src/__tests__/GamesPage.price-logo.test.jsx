// specs/guest-app/guest-app-game-library.md rule 32 — a paid game wears its price on the shelf and in the sheet; a free one wears nothing.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  card, game, library, openGames, paid,
} from './gameFixtures';

afterEach(() => vi.unstubAllGlobals());

describe('the price logo', () => {
  it('shows the price, named for a screen reader, on the shelf and in the sheet', async () => {
    openGames({ 'GET /games': library([paid(), game({ id: 2, name: 'Dobble' })]) });
    await screen.findByText('2 jeux');
    expect(within(card('Mölkky')).getByRole('img', { name: 'Payant, 4,00 €' })).toHaveTextContent('4 €');
    expect(within(card('Dobble')).queryByRole('img', { name: /Payant/ })).toBeNull();
    await userEvent.setup().click(card('Mölkky'));
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: 'Payant, 4,00 €' })).toBeInTheDocument();
  });
});
