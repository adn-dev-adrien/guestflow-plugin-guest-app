/**
 * The views the app sends (specs/guest-app/guest-app-usage.md rules 1-7): one each time a screen is shown, again when the guest comes back
 * after 30 minutes or more. Fire and forget: no retry, no message, nothing on the session. A device the staff opened records nothing.
 */
import { useEffect } from 'react';
import { api } from '../services/api';
import { device } from '../services/device';

/** Rule 6 — `?equipe=1`, set by « Ouvrir » in GuestFlow. */
export const STAFF_MARK = 'staff';
const AWAY_MS = 30 * 60 * 1000;

// The address, the screen, and the module that opens it: without that module the route goes home and nothing was shown.
const SCREEN_OF = [
  ['/livret', 'booklet', 'booklet'], ['/boutique/bain', 'bath', 'shop'], ['/bain/', 'bath', 'shop'], ['/boutique', 'shop', 'shop'], ['/panier', 'cart', 'shop'],
  ['/couchages', 'beds'], ['/voyageurs', 'party'], ['/commande', 'orders'], ['/activites', 'activities', 'soliomap'], ['/pratique', 'places', 'places'],
  ['/domaine', 'estate', 'estate'], ['/recharge', 'evCharging', 'evCharging'], ['/domotique', 'homeAutomation', 'home'],
];

/** `{ screen, detail? }` of a route; a booklet page is the only content the address carries. No screen: `screen` is null. `has`: the modules shown. */
export function screenOf(pathname, has) {
  if (pathname === '/') return { screen: 'home' };
  const [, screen, module] = SCREEN_OF.find(([prefix]) => pathname.startsWith(prefix)) || [];
  if (!screen || (module && !has(module))) return { screen: null };
  const slug = screen === 'booklet' ? pathname.split('/')[2] : null;
  return { screen, ...(slug ? { detail: decodeURIComponent(slug) } : {}) };
}

export function recordView(screen, detail) {
  if (device.get(STAFF_MARK)) return;
  api.view(screen, detail === undefined || detail === null ? undefined : String(detail));
}

/** Records `screen` (with its content) while it is shown; `null` records nothing. */
export function useView(screen, detail) {
  useEffect(() => {
    if (!screen) return undefined;
    recordView(screen, detail);
    let hiddenAt = null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (hiddenAt !== null && Date.now() - hiddenAt >= AWAY_MS) recordView(screen, detail);
      hiddenAt = null;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [screen, detail]);
}
