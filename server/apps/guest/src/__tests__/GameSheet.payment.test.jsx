// specs/guest-app/guest-app-game-library.md rules 32-36 — a paid game, by card or on the note, and the key of a lost answer.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  card, library, openGames, paid,
} from './gameFixtures';
import { OFFLINE } from './guestFixtures';

afterEach(() => vi.unstubAllGlobals());

const openSheet = async (routes, over) => {
  const sent = [];
  const stubbed = openGames({ 'GET /games': library([paid()], over), ...routes });
  const send = stubbed.fetchStub.getMockImplementation();
  stubbed.fetchStub.mockImplementation((url, init) => {
    if (init?.method === 'POST' && String(url).includes('/order')) sent.push(init.headers['Idempotency-Key']);
    return send(url, init);
  });
  const user = userEvent.setup();
  await screen.findByText('1 jeu');
  await user.click(card('Mölkky'));
  return { ...stubbed, user, sent, sheet: within(screen.getByRole('dialog')) };
};

const onNote = library([paid({
  ordered: true, state: 'reserved', stateLabel: 'Réservé', action: 'none', noteLabel: '4,00 € · sur votre note',
})]);

describe('a paid game', () => {
  it('on the note: the sheet stays open in its new state', async () => {
    const { sheet, user, calls } = await openSheet({ 'POST /games/1/order': { orderId: 3, status: 'confirmed', games: onNote } });
    expect(sheet.getByText('Pour tout le séjour')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Ajouter à ma note' }));
    expect(await sheet.findByText('4,00 € · sur votre note')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST').body).toEqual({ payment: 'note' });
  });

  it('by card: the guest is sent to the card page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, assign });
    const { sheet, user, calls } = await openSheet({ 'POST /games/1/order': { orderId: 3, paymentUrl: 'https://pay.exemple.fr/x' } });
    await user.click(sheet.getByRole('button', { name: 'Payer maintenant' }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('https://pay.exemple.fr/x'));
    expect(calls.find((c) => c.method === 'POST').body).toEqual({ payment: 'card' });
  });

  it('a lost answer keeps the key; another way of paying takes a new one', async () => {
    const { sheet, user, sent } = await openSheet({ 'POST /games/1/order': OFFLINE });
    const note = sheet.getByRole('button', { name: 'Ajouter à ma note' });
    await user.click(note);
    await sheet.findByRole('alert');
    await user.click(note);
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toBe(sent[0]);
    await vi.waitFor(() => expect(sheet.getByRole('button', { name: 'Payer maintenant' })).toBeEnabled());
    await user.click(sheet.getByRole('button', { name: 'Payer maintenant' }));
    await vi.waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]).not.toBe(sent[0]);
  });

  it('without a card provider, only the note', async () => {
    const { sheet } = await openSheet({}, { cardAvailable: false });
    expect(sheet.queryByRole('button', { name: 'Payer maintenant' })).toBeNull();
    expect(sheet.getByRole('button', { name: 'Ajouter à ma note' })).toBeEnabled();
  });
});
