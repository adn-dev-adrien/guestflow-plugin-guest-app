// specs/guest-app/guest-app-prepare-stay.md rule 6 — the home's « Préparer votre séjour » card says the server's words and opens its lists in a sheet; no field, no card.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ME_STAY, baseRoutes, renderApp, stubApi } from './guestFixtures';

const CARD = {
  eyebrow: 'Avant de partir', title: 'Préparer votre séjour', text: 'Pour vos valises.', action: 'Voir la liste',
  sections: [{ key: 'onSite', title: 'Sur place', lines: ['Une cafetière.'] }, { key: 'toBring', title: 'À emporter', lines: ['Des chaussures.'] }],
};

describe('HomePage — « Préparer votre séjour »', () => {
  it('shows the card, and its button opens the lists', async () => {
    stubApi(baseRoutes({ 'GET /me': { ...ME_STAY, prepareStay: CARD } }));
    renderApp('/');
    expect(await screen.findByText('Pour vos valises.')).toBeInTheDocument();
    expect(screen.queryByText('Une cafetière.')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Voir la liste' }));
    expect(screen.getByRole('dialog', { name: 'Préparer votre séjour' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sur place' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'À emporter' })).toBeInTheDocument();
    expect(screen.getByText('Des chaussures.')).toBeInTheDocument();
  });

  it('draws nothing without the field', async () => {
    stubApi(baseRoutes());
    renderApp('/');
    await screen.findByText('Jour 2 sur 4');
    expect(screen.queryByText('Préparer votre séjour')).toBeNull();
  });
});
