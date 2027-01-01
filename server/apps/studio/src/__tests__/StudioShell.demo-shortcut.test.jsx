// specs/guest-app/guest-app-demo-mode.md rule 34 — the Studio's top bar opens the guest app's demo in a new tab.
import { expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import StudioShell from '../components/StudioShell';
import { GROUPS, renderStudio } from './studioFixtures';

it('the top bar links to the demo, in a new tab', () => {
  renderStudio(<StudioShell groups={GROUPS} />, { route: '/logement/1/modules' });
  const link = screen.getByRole('link', { name: 'Ouvrir la démo de l’appli séjour' });
  expect(link).toHaveAttribute('href', '/api/guest-app/studio/demo-link?open=1');
  expect(link).toHaveAttribute('target', '_blank');
});
