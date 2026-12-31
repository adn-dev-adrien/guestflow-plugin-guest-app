// specs/guest-app/guest-app-prepare-stay.md rules 14-17 — the cards above the tiles follow `/me.cardOrder`, and the default order without it.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const PREPARE = { eyebrow: 'Avant de partir', title: 'Préparer votre séjour', text: '', action: 'Voir la liste', sections: [] };
const BEDS = { state: 'todo', text: 'Qui dort où ?', cta: 'Répartir les couchages' };
const OFFER = {
  eyebrow: 'Pour bébé', text: 'Un lit bébé peut être installé.', unitPriceLabel: '10 € le lit', max: 1, totals: [{ count: 1, label: 'Ajouter · 10 €' }],
};
const ME = { ...ME_STAY, prepareStay: PREPARE, bedsCard: BEDS, babyBedOffer: OFFER };
const sections = () => [...document.querySelectorAll('section.bedscard, section.babycard')].map((el) => el.textContent);
const follows = (words) => sections().map((text) => words.find((w) => text.includes(w)));
const WORDS = ['Préparer votre séjour', 'Qui dort où ?', 'lit bébé'];

describe('HomePage — the order of the cards', () => {
  it('follows cardOrder, in the DOM', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME, cardOrder: ['babyBedOffer', 'bedsCard', 'prepareStay'] } }));
    renderApp('/');
    await screen.findByText('Qui dort où ?');
    expect(follows(WORDS)).toEqual(['lit bébé', 'Qui dort où ?', 'Préparer votre séjour']);
  });

  it('keeps the default order without cardOrder (a cached /me)', async () => {
    stubApi(baseRoutes({ 'GET /me': ME }));
    renderApp('/');
    await screen.findByText('Qui dort où ?');
    expect(follows(WORDS)).toEqual(WORDS);
  });

  it('keeps a booked cot’s confirmation where its offer was', async () => {
    let booked = false;
    stubApi(baseRoutes({
      'GET /me': () => (booked
        ? { ...ME_STAY, prepareStay: PREPARE, bedsCard: BEDS, cardOrder: ['bedsCard', 'prepareStay'] }
        : { ...ME, cardOrder: ['bedsCard', 'babyBedOffer', 'prepareStay'] }),
      'POST /baby-bed': () => { booked = true; return { confirmation: 'Le lit bébé sera installé.' }; },
    }));
    renderApp('/');
    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter · 10 €' }));
    await screen.findByText('Le lit bébé sera installé.');
    expect(follows([...WORDS, 'sera installé'])).toEqual(['Qui dort où ?', 'lit bébé', 'Préparer votre séjour']);
  });
});
