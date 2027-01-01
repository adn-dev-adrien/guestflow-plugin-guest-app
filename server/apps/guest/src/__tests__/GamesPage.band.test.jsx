// specs/guest-app/guest-app-game-library.md rule 7 — the one band: the search beside « Qui joue ? », its sheet, the clearings.
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { card, game, library, openGames } from './gameFixtures';

afterEach(() => vi.unstubAllGlobals());

const two = () => library([game(), game({ id: 2, name: 'Dobble', minAge: 3, maxPlayers: 5 })]);
const who = () => screen.getByRole('button', { name: /Qui joue|joueur|dès/ });
const closed = () => vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

describe('« Ludothèque » band', () => {
  it('asks who plays, applies at once, removes on a second tap and survives a game sheet', async () => {
    openGames({ 'GET /games': two() });
    const user = userEvent.setup();
    expect(await screen.findByText('2 jeux')).toBeInTheDocument();
    await user.click(who());
    const sheet = await screen.findByRole('dialog', { name: 'Filtrer les jeux' });
    expect(within(sheet).queryByRole('group', { name: 'Quel type de jeu ?' })).toBeNull();
    const ages = within(sheet).getByRole('group', { name: 'Quel âge a le plus jeune ?' });
    const players = within(sheet).getByRole('group', { name: 'Combien de joueurs ?' });
    await user.click(within(ages).getByRole('button', { name: '4' }));
    expect(within(players).getByRole('button', { name: '6+' })).toHaveClass('zero');
    expect(within(players).getByRole('button', { name: '6+' })).toBeEnabled();
    await user.click(within(players).getByRole('button', { name: '2' }));
    await user.click(within(sheet).getByRole('button', { name: 'Voir 1 jeu' }));
    await closed();
    expect(who()).toHaveTextContent('2 joueursdès 4 ans');
    expect(card('Mölkky')).toBeNull();

    await user.click(card('Dobble'));
    await user.click(await screen.findByRole('button', { name: 'Fermer' }));
    await closed();
    await user.click(who());
    const again = within(await screen.findByRole('group', { name: 'Combien de joueurs ?' })).getByRole('button', { name: '2' });
    expect(again).toHaveAttribute('aria-pressed', 'true');
    await user.click(again);
    expect(again).toHaveAttribute('aria-pressed', 'false');
  });

  it('the cross clears the choices and keeps the name; the empty shelf clears everything', async () => {
    openGames({ 'GET /games': two() });
    const user = userEvent.setup();
    const search = await screen.findByRole('searchbox', { name: 'Chercher un jeu' });
    await user.type(search, 'molk');
    expect(screen.getByText('1 jeu')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Effacer les choix' })).toBeNull();

    await user.click(who());
    await user.click(within(await screen.findByRole('group', { name: 'Quel âge a le plus jeune ?' })).getByRole('button', { name: '4' }));
    expect(screen.getByRole('button', { name: 'Aucun jeu' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Fermer' }));
    await closed();
    await user.click(screen.getByRole('button', { name: 'Effacer les choix' }));
    expect(search).toHaveValue('molk');
    expect(screen.getByText('1 jeu')).toBeInTheDocument();
    expect(who()).toHaveTextContent('Qui joue ?');
    expect(who()).toHaveFocus();

    await user.type(search, 'zz');
    await user.click(screen.getByRole('button', { name: 'Effacer les filtres' }));
    expect(search).toHaveValue('');
    expect(screen.getByText('2 jeux')).toBeInTheDocument();
  });

  it('finds a curly apostrophe typed straight, and its cross gives the field back', async () => {
    openGames({ 'GET /games': library([game(), game({ id: 2, name: 'Tour d’équilibre' })]) });
    const user = userEvent.setup();
    const search = await screen.findByRole('searchbox', { name: 'Chercher un jeu' });
    await user.type(search, "d'equi");
    expect(screen.getByText('1 jeu')).toBeInTheDocument();
    expect(card('Mölkky')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Effacer la recherche' }));
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
  });

  it('offers the type once a phone game is listed', async () => {
    openGames({ 'GET /games': library([game(), game({ id: 2, name: 'Kelzik', kind: 'digital', borrowable: false })]) });
    const user = userEvent.setup();
    await screen.findByText('2 jeux');
    await user.click(who());
    const kinds = within(await screen.findByRole('group', { name: 'Quel type de jeu ?' }));
    await user.click(kinds.getByRole('button', { name: 'Sur téléphone' }));
    expect(screen.getByText('1 jeu')).toBeInTheDocument();
  });
});
