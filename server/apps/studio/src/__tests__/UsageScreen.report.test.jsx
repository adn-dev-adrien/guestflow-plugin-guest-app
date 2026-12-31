// specs/guest-app/guest-app-usage.md rules 12-14 — the page renders what the server says: empty, error, the period, a row unfolded.
import {
  expect, test, vi,
} from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import { api } from '../services/api';
import { GROUPS, renderStudio } from './studioFixtures';

vi.mock('../services/api', () => ({ api: { subjects: vi.fn(), usage: vi.fn() } }));

// The navigation column shows from 900 px; from `lg` the stays are a table.
window.matchMedia = vi.fn((query) => ({
  matches: query.includes('min-width:900px'), media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
}));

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
// Through the whole Studio: its address and its menu row are part of the rule.
const open = (groups = GROUPS) => {
  api.subjects.mockResolvedValue({ groups });
  renderStudio(<App />, { route: '/utilisation' });
};

test('the report, then a row unfolded with its link to the fiche', async () => {
  api.usage.mockResolvedValue(DATA);
  open();
  expect(await screen.findByText('1 sur 2')).toBeInTheDocument();
  expect(screen.getByText('Mesure depuis le 1 juillet 2099')).toBeInTheDocument();
  expect(screen.getByText('Jamais ouverte')).toBeInTheDocument();
  expect(screen.queryByText('Code du wifi')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Contenus ouverts par Marie Exemple' }));
  expect(screen.getByText('Code du wifi')).toBeInTheDocument();
  const fiche = screen.getAllByRole('link', { name: 'Voir la fiche' })[0];
  expect(fiche).toHaveAttribute('href', '/reservations/1');
  expect(fiche).toHaveAttribute('target', '_blank');
});

test('the period asks the server again', async () => {
  api.usage.mockResolvedValue(DATA);
  open();
  await screen.findByText('1 sur 2');
  expect(api.usage).toHaveBeenLastCalledWith(1);
  fireEvent.click(screen.getByRole('button', { name: '12 mois' }));
  await waitFor(() => expect(api.usage).toHaveBeenLastCalledWith(12));
});

test('empty, then an error with « Réessayer »', async () => {
  api.usage.mockRejectedValueOnce(new Error('Panne')).mockResolvedValue({ ...DATA, summary: null });
  open();
  expect(await screen.findByText('Panne')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await screen.findByText('Aucune visite sur cette période.')).toBeInTheDocument();
});

test('its menu row is under « Statistiques », marked as the current one, even with no place', async () => {
  api.usage.mockResolvedValue(DATA);
  open([]);
  await screen.findByText('1 sur 2');
  const row = within(screen.getByRole('list', { name: 'Statistiques' })).getByRole('button', { name: 'Utilisation de l’appli' });
  expect(row).toHaveAttribute('aria-current', 'page');
});
