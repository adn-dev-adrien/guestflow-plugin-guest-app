// specs/guest-app/guest-app-usage.md rules 1, 3, 6, 7 — one view per screen shown, again after 30 minutes away, none once the staff opened the
// device, and a failed view leaves the app untouched.
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ME_STAY, OFFLINE, baseRoutes, renderApp, stubApi,
} from './guestFixtures';

import { screenOf } from '../hooks/useUsage';

const bodies = (views) => views.map((c) => c.body);
const visibility = (state) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
};

afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); window.localStorage.clear(); delete document.visibilityState;
});

describe('the views of the app', () => {
  it('records each screen shown once, and the tile that opens a sheet', async () => {
    const { views } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'POST /views': { recorded: true } }));
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await waitFor(() => expect(bodies(views)).toEqual([{ screen: 'home' }]));
    await userEvent.click(screen.getByRole('button', { name: /Wifi/ }));
    await waitFor(() => expect(bodies(views)).toEqual([{ screen: 'home' }, { screen: 'wifi' }]));
  });

  it('a booklet page carries its slug', async () => {
    const { views } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'POST /views': { recorded: true } }));
    renderApp('/livret/depart');
    await waitFor(() => expect(bodies(views)).toEqual([{ screen: 'booklet', detail: 'depart' }]));
  });

  it('a screen whose module the lodging does not show goes home: only the home is recorded', async () => {
    const { views } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'POST /views': { recorded: true } }));
    renderApp('/recharge');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    await waitFor(() => expect(bodies(views)).toEqual([{ screen: 'home' }]));
  });

  it('records the screen again after 30 minutes away, not after 29', async () => {
    const { views } = stubApi(baseRoutes({ 'GET /me': () => ({ ...ME_STAY }), 'POST /views': { recorded: true } }));
    renderApp('/');
    await waitFor(() => expect(bodies(views)).toHaveLength(1));
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    for (const [minutes, expected] of [[29, 1], [30, 2]]) {
      visibility('hidden');
      now += minutes * 60000;
      visibility('visible');
      await waitFor(() => expect(bodies(views)).toHaveLength(expected));
    }
  });

  it('back on a session that died meanwhile, the view waits for the session read again', async () => {
    const { calls, views } = stubApi(baseRoutes({ 'GET /me': () => ({ ...ME_STAY }), 'POST /views': { recorded: true } }));
    renderApp('/');
    await waitFor(() => expect(bodies(views)).toHaveLength(1));
    const reads = calls.filter((c) => c.path === '/me').length;
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    visibility('hidden');
    now += 31 * 60000;
    visibility('visible');
    expect(bodies(views)).toHaveLength(1);
    await waitFor(() => expect(bodies(views)).toHaveLength(2));
    expect(calls.filter((c) => c.path === '/me').length).toBeGreaterThan(reads);
  });

  it('a wide screen records the first page it opens by itself', async () => {
    vi.stubGlobal('matchMedia', (q) => ({ matches: q.includes('min-width'), addEventListener() {}, removeEventListener() {} }));
    const { views } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'GET /booklet': { version: 1, pages: [{ slug: 'arrivee', title: 'Arrivée' }] }, 'POST /views': { recorded: true } }));
    renderApp('/livret');
    await waitFor(() => expect(bodies(views)).toEqual([{ screen: 'booklet' }, { screen: 'booklet', detail: 'arrivee' }]));
  });

  it('a mangled booklet address keeps the app standing', () => {
    expect(screenOf('/livret/%E0', () => true)).toEqual({ screen: 'booklet' });
  });

  it('a link opened by the staff records nothing, then or later', async () => {
    const { views } = stubApi(baseRoutes({ 'POST /sessions': { ended: false }, 'GET /me': ME_STAY }));
    renderApp('/s/tok-1?equipe=1');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    cleanup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Bonjour Marie' });
    expect(bodies(views)).toEqual([]);
  });

  it.each([['offline', OFFLINE], ['a dead session', { status: 401, error: { code: 'SESSION_EXPIRED' } }], ['the plugin off', { status: 404, error: { code: 'PLUGIN_INACTIVE' } }]])(
    'a view refused (%s) changes nothing on screen and reopens no session', async (name, answer) => {
      const { calls, views } = stubApi(baseRoutes({ 'GET /me': ME_STAY, 'POST /views': answer }));
      renderApp('/');
      await screen.findByRole('heading', { name: 'Bonjour Marie' });
      await waitFor(() => expect(bodies(views)).toHaveLength(1));
      expect(calls.some((c) => c.path === '/sessions')).toBe(false);
      expect(screen.getByRole('heading', { name: 'Bonjour Marie' })).toBeInTheDocument();
    },
  );
});
