// specs/guest-app/guest-app-usage.md rules 12-14 — the page renders what the server says: empty, error, the period, a row unfolded.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';

import UsagePage from '../UsagePage';
import guestAppApi from '../guestAppApi';

vi.mock('../guestAppApi', () => ({ default: { getUsage: vi.fn() } }));

const DATA = {
  since: 'Mesure depuis le 1 juillet 2099',
  summary: { openedLabel: '1 sur 2', openedShare: null, medianLabel: '2' },
  screens: [{ key: 'home', label: 'Accueil', ratio: 1, valueLabel: '1 sur 1' }],
  contents: { opened: [{ key: 'booklet:depart', label: 'Départ', screenLabel: 'Livret', valueLabel: '1 séjour' }], unopened: [{ key: 'places:1', label: 'Pharmacie', screenLabel: 'Pratique' }] },
  stays: [
    {
      key: 'reservation:1', guest: 'Marie Exemple', lodging: 'La Granja', datesLabel: '6 juil. → 9 juil.', opened: true, visitsLabel: '2 visites', lastVisitLabel: '7 juil., 14:00', screensLabel: 'Accueil', fichePath: '/reservations/1',
      contents: [{ key: 'booklet:wifi', label: 'Code du wifi', screenLabel: 'Livret', countLabel: '3 vues' }],
    },
    {
      key: 'reservation:2', guest: 'Paul Modèle', lodging: 'L’Estiva', datesLabel: '6 juil.', opened: false, visitsLabel: 'Jamais ouverte', lastVisitLabel: '', screensLabel: '', fichePath: '/reservations/2', contents: [],
    },
  ],
};
const open = () => render(<MemoryRouter><UsagePage /></MemoryRouter>);

beforeEach(() => { vi.clearAllMocks(); });

test('the report, then a row unfolded with its link to the fiche', async () => {
  guestAppApi.getUsage.mockResolvedValue(DATA);
  open();
  expect(await screen.findByText('1 sur 2')).toBeInTheDocument();
  expect(screen.getByText('Mesure depuis le 1 juillet 2099')).toBeInTheDocument();
  expect(screen.getByText('Jamais ouverte')).toBeInTheDocument();
  expect(screen.queryByText('Code du wifi')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Contenus ouverts par Marie Exemple' }));
  expect(screen.getByText('Code du wifi')).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'Voir la fiche' })[0].getAttribute('href')).toMatch(/^\/reservations\/1/);
});

test('the period asks the server again', async () => {
  guestAppApi.getUsage.mockResolvedValue(DATA);
  open();
  await screen.findByText('1 sur 2');
  expect(guestAppApi.getUsage).toHaveBeenLastCalledWith(1);
  fireEvent.click(screen.getByRole('button', { name: '12 mois' }));
  expect(guestAppApi.getUsage).toHaveBeenLastCalledWith(12);
});

test('empty, then an error with « Réessayer »', async () => {
  guestAppApi.getUsage.mockRejectedValueOnce(new Error('Panne')).mockResolvedValue({ ...DATA, summary: null });
  open();
  expect(await screen.findByText('Panne')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('Aucune visite sur cette période.')).toBeInTheDocument();
});
