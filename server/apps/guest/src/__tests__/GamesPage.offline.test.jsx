// specs/guest-app/guest-app-game-library.md edge case « Offline » — the list read once stays readable; ordering asks for the network.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { card, openGames } from './gameFixtures';

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../../public/sw.js'), 'utf8');
const ORIGIN = 'https://sejour.example.test';

/** The worker with one in-memory cache and a switchable network. */
function boot() {
  const store = new Map();
  const cache = { match: async (r) => store.get(r.url)?.clone(), put: async (r, res) => { store.set(r.url, res); }, keys: async () => [] };
  const net = { online: true };
  const listeners = {};
  vm.runInNewContext(SOURCE, {
    self: { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn; } },
    caches: { open: async () => cache, match: cache.match },
    fetch: async () => { if (!net.online) throw new TypeError('Failed to fetch'); return new Response('games'); },
    URL, Response, Promise, JSON, Error, Array,
  });
  const dispatch = (pathname, method = 'GET') => {
    let answered = null;
    listeners.fetch({ request: { url: ORIGIN + pathname, method, mode: 'cors' }, respondWith: (p) => { answered = p; } });
    return answered;
  };
  return { net, dispatch };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('« Ludothèque » offline', () => {
  it('the worker keeps the list, not the writes', async () => {
    const sw = boot();
    await sw.dispatch('/public/v1/guest/games?lang=fr');
    sw.net.online = false;
    expect(await (await sw.dispatch('/public/v1/guest/games?lang=fr')).text()).toBe('games');
    expect(sw.dispatch('/public/v1/guest/games/1/reserve', 'POST')).toBeNull();
  });

  it('the sheet reads, and ordering waits for the network', async () => {
    openGames();
    await screen.findByText('1 jeu');
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    await userEvent.setup().click(card('Mölkky'));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByRole('button', { name: 'Réserver ce jeu' })).toBeDisabled();
    expect(sheet.getByText('Connexion nécessaire')).toBeInTheDocument();
  });
});
