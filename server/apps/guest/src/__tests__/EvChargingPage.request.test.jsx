// specs/guest-app/guest-app-ev-charge-request.md rules 1-5, 11 — « Demander une recharge » on « Recharge »: each state the server answers, the confirmation, a failed send.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ME_STAY, OFFLINE, baseRoutes, renderApp, stubApi,
} from './guestFixtures';

const ME = {
  ...ME_STAY,
  modules: [...(ME_STAY.modules || []), { key: 'evCharging' }],
  tiles: [...ME_STAY.tiles, { key: 'evCharging', label: 'Recharge', order: 4 }],
};
const view = (request) => ({ pricePerKwh: 0.35, priceLabel: '0,35 € / kWh', request, active: null, past: [] });
const OPEN = view({ state: 'open', label: 'Demander une recharge' });
const SENT = 'L’équipe est prévenue · 18 h 42';

const open = (routes) => {
  const stubbed = stubApi(baseRoutes({ 'GET /me': ME, ...routes }));
  renderApp('/recharge');
  return stubbed;
};
const button = () => screen.queryByRole('button', { name: 'Demander une recharge' });

afterEach(() => vi.unstubAllGlobals());

describe('« Demander une recharge »', () => {
  it.each([
    ['early', 'La demande de recharge s’ouvre après votre accueil.'],
    ['away', 'Demande possible demain à partir de 8 h'],
  ])('%s: the server’s sentence, no button', async (state, label) => {
    open({ 'GET /ev-charging': view({ state, label }) });
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(button()).toBeNull();
  });

  it('asks before sending; « Annuler » sends nothing, « Confirmer » shows the sent line', async () => {
    let asked = false;
    const { calls } = open({
      'GET /ev-charging': () => (asked ? view({ state: 'sent', label: SENT }) : OPEN),
      'POST /ev-charging/request': () => { asked = true; return { sentAt: 'x', sentLabel: SENT }; },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Demander une recharge' }));
    expect(screen.getByText('L’équipe est prévenue et vient vous voir.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    await user.click(await screen.findByRole('button', { name: 'Demander une recharge' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('status')).toHaveTextContent(SENT);
    expect(button()).toBeNull();
  });

  it('a demo session: the sent line holds although nothing is stored', async () => {
    open({ 'GET /ev-charging': OPEN, 'POST /ev-charging/request': { sentAt: 'x', sentLabel: SENT, demo: true } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Demander une recharge' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('status')).toHaveTextContent(SENT);
  });

  it('a send that fails keeps the sheet open with the error and « Confirmer »', async () => {
    open({ 'GET /ev-charging': OPEN, 'POST /ev-charging/request': OFFLINE });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Demander une recharge' }));
    await user.click(await screen.findByRole('button', { name: 'Confirmer' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirmer' })).toBeEnabled();
  });
});
