/**
 * StudioRedirect — « Studio de l'appli » of the side menu (specs/guest-app/guest-app.md rule 47): the Studio is a separate app the server
 * serves at `/studio`, out of this router's reach, so the entry's own page leaves GuestFlow for it. `replace` keeps « back » on the page left.
 */
import { useEffect } from 'react';
import { LoadingState } from '../sdk';

export default function StudioRedirect() {
  useEffect(() => { window.location.replace('/studio'); }, []);
  return <LoadingState label="Ouverture du Studio…" />;
}
