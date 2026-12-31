// specs/guest-app/guest-app.md rule 47 — « Studio de l'appli » in the side menu.
import { render, screen } from '@testing-library/react';
import guestApp from '../index';
import StudioRedirect from '../StudioRedirect';

it('sits right under « Commandes clients », for admins only', () => {
  const { contributes } = guestApp;
  expect(contributes['nav.items'].map((i) => i.label)).toEqual(['Commandes clients', 'Studio de l’appli']);
  expect(contributes.routes.find((r) => r.path === '/studio-appli').roles).toEqual(['admin']);
});

it('leaves GuestFlow for the Studio without adding a step to « back »', () => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  render(<StudioRedirect />);
  expect(replace).toHaveBeenCalledWith('/studio');
  expect(screen.getByText('Ouverture du Studio…')).toBeInTheDocument();
  vi.unstubAllGlobals();
});
