// specs/guest-app/guest-app-game-library.md rule 35 — the order of a paid game leads back to « Ludothèque », never to the cart.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME_GAMES, library } from './gameFixtures';
import { baseRoutes, renderApp, stubApi } from './guestFixtures';

const order = (status) => ({
  id: 3, status, statusLabel: status, payment: 'card', createdAt: '2099-07-06T16:00:00+02:00', totalLabel: '4,00 €',
  lines: [{ kind: 'game', id: 1, title: 'Mölkky', label: 'Mölkky', total: 4, totalLabel: '4,00 €' }],
});

const open = (status, path = '/commandes/3') => {
  stubApi(baseRoutes({
    'GET /me': ME_GAMES, 'GET /games': library(), 'GET /orders/3': order(status), 'POST /orders/3/abandon': { cartLines: [{ kind: 'game', id: 1 }] },
  }));
  renderApp(path);
};
const shelf = () => screen.findByRole('heading', { name: 'Ludothèque' });

afterEach(() => vi.unstubAllGlobals());

describe('the order of a game', () => {
  it('confirmed: its own heading, and back to the games', async () => {
    open('paid', '/commandes/3?confirmation=1');
    expect(await screen.findByRole('heading', { name: 'Jeu commandé' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retour à la ludothèque' }));
    expect(await shelf()).toBeInTheDocument();
  });

  it('awaiting payment: abandoning goes to the games and fills no cart', async () => {
    open('awaiting_payment');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Abandonner ce paiement' }));
    expect(await shelf()).toBeInTheDocument();
    expect(window.localStorage.getItem('cart') || '').not.toContain('game');
  });

  it('the page’s back arrow leads to the games', async () => {
    open('paid');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Retour' }));
    expect(await shelf()).toBeInTheDocument();
  });
});
