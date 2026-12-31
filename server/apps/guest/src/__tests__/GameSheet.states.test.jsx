// specs/guest-app/guest-app-game-library.md rules 8-13, 36 — what the sheet offers in each state, and a refusal.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { card, game, library, openGames } from './gameFixtures';

afterEach(() => vi.unstubAllGlobals());

const openSheet = async (body, routes) => {
  const stubbed = openGames({ 'GET /games': body, ...routes });
  const user = userEvent.setup();
  await screen.findByText(/^\d+ jeux?$/);
  await user.click(card(body.games[0].name));
  return { ...stubbed, user, sheet: within(screen.getByRole('dialog')) };
};

const reserved = game({
  state: 'reserved', stateLabel: 'Réservé', action: 'none', loanId: 7, cancellable: true, noteLabel: 'Réservé, gardé jusqu’à demain 20 h.',
});

describe('a game’s sheet', () => {
  it('reserves, stays open in its new state, then cancels', async () => {
    const { sheet, user, calls } = await openSheet(library(), {
      'POST /games/1/reserve': library([reserved], { mine: [{ loanId: 7, gameId: 1, name: 'Mölkky', state: 'reserved', hint: 'À retirer au bâtiment d’accueil' }] }),
      'POST /games/loans/7/cancel': library(),
    });
    expect(sheet.getByText('À retirer au bâtiment d’accueil.')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Réserver ce jeu' }));
    expect(await sheet.findByText('Réservé, gardé jusqu’à demain 20 h.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Vos jeux', hidden: true })).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Annuler la réservation' }));
    expect(await sheet.findByRole('button', { name: 'Réserver ce jeu' })).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
  });

  it('a refusal is shown in the sheet and the list is read again', async () => {
    let taken = false;
    const { sheet, user } = await openSheet(library(), {
      'GET /games': () => library([taken ? game({ state: 'taken', stateLabel: 'Emprunté', action: 'none', noteLabel: 'Emprunté en ce moment.' }) : game()]),
      'POST /games/1/reserve': () => { taken = true; return { status: 409, error: { code: 'GAME_TAKEN', message: 'Ce jeu vient d’être réservé' } }; },
    });
    await user.click(sheet.getByRole('button', { name: 'Réserver ce jeu' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent('Ce jeu vient d’être réservé');
    expect(await sheet.findByText('Emprunté en ce moment.')).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Réserver ce jeu' })).toBeNull();
  });

  it('before the stay: greyed, with the server’s sentence', async () => {
    const { sheet } = await openSheet(library([game({ action: 'none' })], { canOrder: false, closedLabel: 'À réserver dès votre arrivée' }));
    expect(sheet.getByRole('button', { name: 'Réserver' })).toBeDisabled();
    expect(sheet.getByText('À réserver dès votre arrivée')).toBeInTheDocument();
  });

  it('the limit of games at a time is said, without a button', async () => {
    const limit = '2 jeux à la fois : rapportez-en un pour prendre celui-ci.';
    const { sheet } = await openSheet(library([game({ action: 'none' })], { limitLabel: limit }));
    expect(sheet.getByText(limit)).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /Réserver/ })).toBeNull();
  });

  it('a paid reservation is not cancelled here', async () => {
    const { sheet } = await openSheet(library([game({ ...reserved, cancellable: false })]));
    expect(sheet.getByText('Un changement d’avis ? Contactez-nous.')).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: 'Annuler la réservation' })).toBeNull();
  });

  it('an address opens in a new tab', async () => {
    const { sheet } = await openSheet(library([game({
      borrowable: false, playable: true, url: 'https://jeu.exemple.fr', state: 'play', action: 'none',
    })]));
    const play = sheet.getByRole('link', { name: 'Jouer' });
    expect(play).toHaveAttribute('href', 'https://jeu.exemple.fr');
    expect(play).toHaveAttribute('target', '_blank');
    expect(play).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('the photos open full screen', async () => {
    const { sheet, user } = await openSheet(library([game({ photos: ['/uploads/a.jpg', '/uploads/b.jpg'] })]));
    expect(sheet.getByText('2 photos')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Agrandir la photo 2' }));
    expect(screen.getByRole('dialog', { name: 'Photos', hidden: true })).toBeInTheDocument();
  });
});
