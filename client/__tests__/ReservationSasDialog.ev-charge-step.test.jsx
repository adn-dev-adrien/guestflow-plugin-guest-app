// specs/guest-app/guest-app-ev-charging.md rule 12 — « Arrêter et facturer » is the first page of the departure SAS; once the charge is stopped the page stays,
// done, for the rest of the dialog session, so « Suivant » goes on to the normal next page instead of jumping to the recap.
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import guestAppApi from '../guestAppApi';
import { lacksPlugins } from '../../sdk/testing';

// Loaded only where the sas plugin is laid: alone in the core kit, this file's tests are skipped (specs/plugins/plugin-core-kit.md rule 7).
const { sasPayload, renderDialog, clickBtn } = Object.values(import.meta.glob('../../sas/__tests__/sasFixtures.jsx', { eager: true }))[0] || {};
const { departurePreviewLikeTheServer } = Object.values(import.meta.glob('../../sas/__tests__/sasPreviewFake.js', { eager: true }))[0] || {};

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));
vi.mock('../guestAppApi', () => ({ default: { setEvPayer: vi.fn() } }));

const evCharge = { energyLabel: '23,4 kWh', amountLabel: '8,19 €', sinceLabel: 'depuis 14 h 02', priceLabel: '0,35 € le kWh' };
const payload = (withCharge) => sasPayload({
  reservation: { cautionAmount: 0 },
  cleaning: { included: true, price: null },
  pluginData: withCharge ? { 'guest-app': { evCharge } } : {},
});

beforeEach(() => {
  vi.clearAllMocks();
  if (departurePreviewLikeTheServer) api.previewDepartureSas.mockImplementation(departurePreviewLikeTheServer(api));
});

test.skipIf(lacksPlugins(['sas']))('after « Arrêter et facturer » the step stays, done, and « Suivant » reaches the next page, not the recap', async () => {
  api.getReservationSas.mockResolvedValueOnce(payload(true)).mockResolvedValue(payload(false));
  guestAppApi.setEvPayer.mockResolvedValue({ billed: true, summary: 'Facturé · 23,4 kWh · 8,19 €', notes: [] });
  renderDialog({ mode: 'departure' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  fireEvent.click(await screen.findByRole('button', { name: 'Arrêter et facturer' }));
  expect(await screen.findByText('Facturé · 23,4 kWh · 8,19 €')).toBeTruthy();
  await waitFor(() => expect(api.getReservationSas).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('Récapitulatif')).toBeNull();
  clickBtn('Suivant');
  expect(await screen.findByText(/serviettes, les peignoirs et les draps sont-ils tous là/)).toBeTruthy();
});

test.skipIf(lacksPlugins(['sas']))('« Rien consommé » stays on the page too', async () => {
  api.getReservationSas.mockResolvedValueOnce(payload(true)).mockResolvedValue(payload(false));
  guestAppApi.setEvPayer.mockResolvedValue({ billed: false, summary: 'Rien consommé', notes: [] });
  renderDialog({ mode: 'departure' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  fireEvent.click(await screen.findByRole('button', { name: 'Arrêter et facturer' }));
  expect(await screen.findByText('Rien consommé')).toBeTruthy();
});
