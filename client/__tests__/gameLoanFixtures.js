// The loans view as the server words it (`GET /api/guest-app/game-loans`), shared by the « Ludothèque » suites.
export const jean = { reservationId: 7, guestName: 'Jean Martin', lodgingName: 'Le Gîte' };

export const uno = { id: 1, name: 'Uno', photo: null, freeLabel: '1 sur 2 disponible', free: 1, priceLabel: null, holders: [] };
export const escape = { id: 2, name: 'Énigme au château', photo: null, freeLabel: '1 sur 1 disponible', free: 1, priceLabel: '4,00 €', holders: [] };
export const taken = { id: 3, name: 'Mölkky', photo: null, freeLabel: '0 sur 1 disponible', free: 0, priceLabel: null, holders: [] };

export const loan = (over = {}) => ({
  id: 11, gameId: 1, name: 'Uno', photo: null, reservationId: 7, guestName: 'Jean Martin', lodgingName: 'Le Gîte',
  whenLabel: 'réservé à 14 h 02', billingLabel: null, missing: false, canScrap: false, ...over,
});

export const view = (over = {}) => ({
  available: true, summary: '1 à remettre', toHand: [loan()], out: [], games: [uno, escape, taken], stays: [jean], ...over,
});

/** Each gesture comes a second after the one before: the dialog ignores a tap too close to the step it landed on. */
export const slowFingers = () => {
  let at = Date.now();
  return vi.spyOn(Date, 'now').mockImplementation(() => { at += 1000; return at; });
};
