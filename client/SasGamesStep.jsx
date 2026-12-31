/**
 * SasGamesStep — « Jeux à rendre », the departure SAS page of a stay holding a game (specs/guest-app/guest-app-game-library.md rules 22-24).
 *
 * « Pas rendu » / « Rendu » per game, each written at once; « Pas rendu » on a game with a replacement price first asks « Ne pas facturer » /
 * « Ajouter à la note » and is written once that is chosen. The wizard's « Suivant » cannot be held by a plugin step: the page says what is
 * missing and the server refuses the departure (`GAMES_UNANSWERED`).
 *
 * Props: `data` (`pluginData['guest-app']` of the SAS, `{ games }`), `onRefresh` (reads the SAS data and the recap again).
 */
import React, { useRef, useState } from 'react';
import {
  Alert, Box, Stack, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import guestAppApi from './guestAppApi';
import GamePhoto from './GamePhoto';
import { GAMES_MOVED } from './gamesMoved';

const isComplete = (game) => game.answer === 'returned'
  || (game.answer === 'missing' && (!game.replacementLabel || (game.billed !== null && game.billed !== undefined)));

function Answers({ label, value, options, disabled, onPick }) {
  return (
    <ToggleButtonGroup
      exclusive
      fullWidth
      color="primary"
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(_, next) => { if (next !== null) onPick(next); }}
      sx={{ maxWidth: { sm: 360 } }}
    >
      {options.map(([key, text]) => <ToggleButton key={key} value={key} sx={{ minHeight: 44 }}>{text}</ToggleButton>)}
    </ToggleButtonGroup>
  );
}

export default function SasGamesStep({ data, onRefresh }) {
  // « Pas rendu » touched, waiting for « facturer ou non » before anything is written.
  const [asked, setAsked] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const sending = useRef(false);
  const games = (data && data.games) || [];
  if (!games.length) return null;

  const write = async (id, action, body) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      await guestAppApi.gameLoanAction(id, action, body);
      window.dispatchEvent(new Event(GAMES_MOVED));
    } catch (err) {
      setError(err.message || 'La réponse n’a pas pu être enregistrée.');
    }
    try {
      if (onRefresh) await onRefresh();
      setAsked((prev) => ({ ...prev, [id]: false }));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const answer = (game, next) => {
    if (next === 'missing' && game.replacementLabel) {
      setAsked((prev) => ({ ...prev, [game.id]: game.answer !== 'missing' }));
    } else if (next === 'returned' && game.answer === 'returned') {
      setAsked((prev) => ({ ...prev, [game.id]: false }));
    } else {
      write(game.id, next === 'missing' ? 'missing' : 'return');
    }
  };

  return (
    <Stack spacing={2} sx={{ p: { xs: 1.5, sm: 2 } }}>
      <Typography variant="body1">{games.length > 1 ? 'Avez-vous rapporté ces jeux ?' : 'Avez-vous rapporté ce jeu ?'}</Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {games.map((game) => {
        const shown = asked[game.id] ? 'missing' : game.answer;
        let billed = null;
        if (!asked[game.id] && typeof game.billed === 'boolean') billed = game.billed ? 'bill' : 'free';
        return (
          <Stack key={game.id} spacing={1} sx={{ pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <GamePhoto src={game.photo} />
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography sx={{ fontWeight: 600 }}>{game.name}</Typography>
                <Typography variant="body2" color="text.secondary">{game.sinceLabel}</Typography>
              </Box>
            </Box>
            <Answers label={game.name} value={shown} disabled={busy} options={[['missing', 'Pas rendu'], ['returned', 'Rendu']]} onPick={(next) => answer(game, next)} />
            {shown === 'missing' && (game.replacementLabel ? (
              <>
                <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>{`Prix de remplacement : ${game.replacementLabel}`}</Typography>
                <Answers
                  label={`Remplacement de ${game.name}`}
                  value={billed}
                  disabled={busy}
                  options={[['free', 'Ne pas facturer'], ['bill', 'Ajouter à la note']]}
                  onPick={(next) => write(game.id, 'missing', { bill: next === 'bill' })}
                />
              </>
            ) : (
              <Typography variant="body2" color="text.secondary">Aucun prix de remplacement : le jeu est seulement noté « Non rendu ».</Typography>
            ))}
          </Stack>
        );
      })}
      {!games.every(isComplete) && <Alert severity="info">Répondre pour chaque jeu avant de valider le départ.</Alert>}
    </Stack>
  );
}
