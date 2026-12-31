// specs/guest-app/guest-app-ev-charge-request.md rules 8-9, 15-16, 19 — the home line's requests and question, what the push opens, and the charges' list.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import EvChargingDialog from '../EvChargingDialog';
import EvChargingHomeLine from '../EvChargingHomeLine';
import {
  anna, jean, payerOf, renderWith, view,
} from './evChargingFixtures';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn(), setEvPayer: vi.fn(), answerEvQuestion: vi.fn() } }));

const asked = view({ requests: [{ reservationId: 8, label: 'Demandée par Anna Roche · La Granja · 18 h 42' }] });
const resumed = view({ payer: payerOf(jean), question: { askedAt: 'at-1', label: 'Nouvelle recharge à 9 h 15 : pour qui ?' } });

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.setEvPayer.mockResolvedValue({ notes: [] });
  guestAppApi.answerEvQuestion.mockResolvedValue({ notes: [] });
});

it('the line says who asked; the push opens the dialog on that stay and closing drops both parameters', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(asked);
  const { probe } = renderWith(<EvChargingHomeLine />, '/?prise-ve=1&sejour=8');
  expect(await screen.findByRole('button', { name: 'Facturer à Anna Roche' })).toBeInTheDocument();
  expect(screen.getByText('Demandée par Anna Roche · La Granja · 18 h 42')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(probe.search).toBe(''));
});

it('the question’s push: two answers and another stay; the guest keeps paying', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(resumed);
  renderWith(<EvChargingHomeLine />, '/?prise-ve=reprise');
  expect(await screen.findByRole('button', { name: 'Votre véhicule' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Jean Martin · Le Gîte' }));
  expect(guestAppApi.answerEvQuestion).toHaveBeenCalledWith(true, 'at-1');
});

it('the question stays on the line; « Un autre séjour » leads to the usual choice', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(resumed);
  renderWith(<EvChargingHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Nouvelle recharge à 9 h 15 : pour qui ?' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Un autre séjour' }));
  expect(screen.getByRole('radiogroup', { name: 'Qui paie la recharge ?' })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: new RegExp(anna.guestName) })).toBeInTheDocument();
});

it('from a fiche the dialog reads and lists that stay’s charges', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ runs: [{ id: 1, label: '31 déc. · 9 h 15 – 9 h 22 · 0,8 kWh', who: 'Jean Martin' }] }));
  renderWith(<EvChargingDialog open onClose={() => {}} reservationId={7} />);
  expect(await screen.findByText('31 déc. · 9 h 15 – 9 h 22 · 0,8 kWh · Jean Martin')).toBeInTheDocument();
  expect(guestAppApi.getEvCharging).toHaveBeenCalledWith(7);
});

it('« Votre véhicule » says the charge is not the guest’s, even once the socket is gone from the house', async () => {
  guestAppApi.getEvCharging.mockResolvedValue({
    configured: false, ownerLabel: 'Votre véhicule', candidates: [], requests: [], runs: [], session: null, refusal: null, payer: payerOf(jean), question: resumed.question,
  });
  renderWith(<EvChargingHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Nouvelle recharge à 9 h 15 : pour qui ?' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Votre véhicule' }));
  expect(guestAppApi.answerEvQuestion).toHaveBeenCalledWith(false, 'at-1');
});
