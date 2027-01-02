/**
 * GameLoansHomeLine — the « Ludothèque » line of the home (specs/guest-app/guest-app-game-library.md rules 15-19, 38), a `dashboard.status`
 * contribution: the games to hand over, those the guests hold, and « Donner des jeux » (`GiveGamesDialog`). Every sentence, count and right is the server's (`/api/guest-app/game-loans`), read every 30 s while the
 * page is visible. Not drawn while `available` is false.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, Button, Card, CardContent, Typography,
} from '@mui/material';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import {
  ErrorAlert, StatusBadge, useAppDialogs, useToast,
} from '../sdk';
import guestAppApi from './guestAppApi';
import GamePhoto from './GamePhoto';
import GiveGamesDialog from './GiveGamesDialog';
import { GAMES_MOVED } from './gamesMoved';

const POLL_MS = 30 * 1000;
const touch = { minHeight: 44 };
const figures = { fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' };

function useGameLoans() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(false);
  // Only the latest answer lands: a poll started before a gesture never puts the old lists back.
  const seq = useRef(0);
  const put = useCallback((next) => { seq.current += 1; setView(next); setError(false); }, []);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const body = await guestAppApi.getGameLoans();
      if (mine === seq.current) { setView(body); setError(false); }
    } catch {
      if (mine === seq.current) setError(true);
    }
  }, []);
  useEffect(() => {
    reload();
    const timer = setInterval(() => { if (!document.hidden) reload(); }, POLL_MS);
    // The departure SAS answers over this page: its loans move here at once.
    window.addEventListener(GAMES_MOVED, reload);
    return () => { clearInterval(timer); window.removeEventListener(GAMES_MOVED, reload); seq.current += 1; };
  }, [reload]);
  return { view, error, reload, put };
}

function Loans({ title, loans, children }) {
  if (!loans.length) return null;
  return (
    <Box sx={{ mt: 2 }}>
      <Typography variant="subtitle2" component="h3">{title}</Typography>
      <Box component="ul" aria-label={title} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {loans.map((loan) => (
          <Box
            component="li"
            key={loan.id}
            sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' }, gap: 1, py: 1, borderTop: 1, borderColor: 'divider' }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: 1, minWidth: 0 }}>
              <GamePhoto src={loan.photo} />
              <Box sx={{ minWidth: 0 }}>
                <Typography id={`game-loan-${loan.id}`} sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{loan.name}</Typography>
                <Typography variant="body2" color="text.secondary" sx={figures}>
                  {[loan.guestName, loan.lodgingName, loan.whenLabel, loan.billingLabel].filter(Boolean).join(' · ')}
                </Typography>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 1 }}>
              {children(loan, { sx: touch, 'aria-describedby': `game-loan-${loan.id}` })}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export default function GameLoansHomeLine() {
  const { view, error, reload, put } = useGameLoans();
  const { showSuccess, showError } = useToast();
  const { confirm } = useAppDialogs();
  const [giving, setGiving] = useState(false);
  const [busy, setBusy] = useState(false);
  // A second touch lands before the buttons are drawn disabled.
  const sending = useRef(false);

  // Resolves to `{ error }` (`error` unset once done), or to nothing while another request is on its way.
  const run = async (request) => {
    if (sending.current) return undefined;
    sending.current = true;
    setBusy(true);
    try {
      const {
        view: next, message, undoId, undoIds,
      } = await request();
      put(next);
      // One loan after « Remis » / « Rendu », the whole gift after « Donner des jeux » (rule 44).
      let undo = null;
      if (undoId) undo = () => act(undoId, 'undo');
      else if (undoIds?.length) undo = () => report(() => guestAppApi.undoGameLoans(undoIds));
      showSuccess(message, undo ? { label: 'Annuler', onClick: undo } : null);
      return {};
    } catch (error) {
      reload();
      return { error };
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  async function report(request) {
    const done = await run(request);
    if (done?.error) showError(done.error.message || 'Le changement n’a pas pu être enregistré.');
  }
  function act(id, action) {
    return report(() => guestAppApi.gameLoanAction(id, action));
  }
  const give = async (body) => {
    const done = await run(() => guestAppApi.giveGames(body));
    if (done && !done.error) setGiving(false);
    return done?.error;
  };
  const scrap = async (loan) => {
    const ok = await confirm({
      title: 'Retirer du stock ?',
      message: `« ${loan.name} » perd un exemplaire et le prêt de ${loan.guestName} est clos.`,
      confirmLabel: 'Retirer du stock',
    });
    if (ok) act(loan.id, 'scrap');
  };

  if (!view) return error ? <ErrorAlert message="Impossible de lire la ludothèque." onRetry={reload} sx={{ mb: 2 }} /> : null;
  if (!view.available) return null;

  return (
    <Card component="section" aria-label="Ludothèque" sx={{ mb: 2 }}>
      <CardContent sx={{ p: { xs: 1.5, sm: 2 }, '&:last-child': { pb: { xs: 1.5, sm: 2 } } }}>
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, alignItems: { sm: 'center' }, gap: 1.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: 1, minWidth: 0 }}>
            <CasinoOutlinedIcon sx={{ color: 'text.secondary' }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" color="text.secondary">Ludothèque</Typography>
              <Typography sx={{ fontWeight: 600, ...figures }}>{view.summary}</Typography>
            </Box>
          </Box>
          <Button variant="contained" sx={touch} onClick={() => setGiving(true)}>Donner des jeux</Button>
        </Box>
        <Loans title="À remettre" loans={view.toHand}>
          {(loan, button) => (
            <>
              <Button {...button} disabled={busy} onClick={() => act(loan.id, 'cancel')}>Annuler</Button>
              <Button {...button} variant="outlined" disabled={busy} onClick={() => act(loan.id, 'hand')}>Remis</Button>
            </>
          )}
        </Loans>
        <Loans title="Chez les clients" loans={view.out}>
          {(loan, button) => (
            <>
              {loan.missing && <StatusBadge status="error" label="Non rendu" />}
              {loan.canScrap && <Button {...button} color="error" disabled={busy} onClick={() => scrap(loan)}>Retirer du stock</Button>}
              <Button {...button} variant="outlined" disabled={busy} onClick={() => act(loan.id, 'return')}>Rendu</Button>
            </>
          )}
        </Loans>
      </CardContent>
      {giving && <GiveGamesDialog view={view} busy={busy} give={give} onClose={() => setGiving(false)} />}
    </Card>
  );
}
