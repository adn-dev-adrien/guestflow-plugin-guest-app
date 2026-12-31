/**
 * GameLoansHomeLine — the « Ludothèque » line of the home (specs/guest-app/guest-app-game-library.md rules 15-19, 38), a `dashboard.status`
 * contribution: the games to hand over, those the guests hold, and « Donner un jeu » (the game, then the stay; a paid game the stay has not
 * ordered asks how it is settled). Every sentence, count and right is the server's (`/api/guest-app/game-loans`), read every 30 s while the
 * page is visible. Not drawn while `available` is false.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, List, ListItemButton, ListItemText, Stack, TextField, Typography,
} from '@mui/material';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';
import {
  ErrorAlert, FormDialog, StatusBadge, useAppDialogs, useToast,
} from '../sdk';
import guestAppApi from './guestAppApi';
import GamePhoto from './GamePhoto';
import { GAMES_MOVED } from './gamesMoved';

const POLL_MS = 30 * 1000;
const touch = { minHeight: 44 };
const figures = { fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' };
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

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

function Pick({ onClick, disabled, photo, primary, secondary }) {
  return (
    <ListItemButton onClick={onClick} disabled={disabled} sx={{ minHeight: 56, gap: 1.5, px: 1, borderRadius: 1 }}>
      {photo !== undefined && <GamePhoto src={photo} size={44} />}
      <ListItemText primary={primary} secondary={secondary} sx={figures} />
    </ListItemButton>
  );
}

/** Rules 16, 38 — the game, then the stay: done. `give` resolves to the refusal's sentence, or to nothing. */
function GiveGameDialog({ view, busy, give, onClose }) {
  const [search, setSearch] = useState('');
  const [gameId, setGameId] = useState(null);
  const [stayId, setStayId] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const game = view.games.find((g) => g.id === gameId);
  const stay = view.stays.find((s) => s.reservationId === stayId);
  const found = view.games.filter((g) => plain(g.name).includes(plain(search)));

  const send = async (reservationId, billing) => {
    setRefusal(null);
    const said = await give({ gameId, reservationId, ...(billing && { billing }) });
    if (said) { setRefusal(said); setGameId(null); setStayId(null); }
  };
  const toStay = (s) => {
    if (game.priceLabel && !s.orderedGameIds.includes(game.id)) setStayId(s.reservationId);
    else send(s.reservationId);
  };

  let body;
  if (!game) {
    body = (
      <Stack spacing={1}>
        {/* The client SDK exports no SearchField: a plain search field, 16 px so iOS does not zoom. */}
        <TextField
          type="search"
          size="small"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Chercher un jeu"
          slotProps={{ htmlInput: { 'aria-label': 'Chercher un jeu', autoComplete: 'off' } }}
          sx={{ '& input': { fontSize: 16, minHeight: 28 } }}
        />
        {found.length === 0 && <Typography color="text.secondary">Aucun jeu à ce nom.</Typography>}
        <List disablePadding>
          {found.map((g) => <Pick key={g.id} photo={g.photo} primary={g.name} secondary={g.freeLabel} disabled={g.free < 1} onClick={() => setGameId(g.id)} />)}
        </List>
      </Stack>
    );
  } else if (stay) {
    body = (
      <Stack spacing={1.5}>
        <Typography sx={figures}>{`${game.name} est payant : ${game.priceLabel} pour ${stay.guestName}.`}</Typography>
        <Button variant="contained" sx={touch} disabled={busy} onClick={() => send(stay.reservationId, 'note')}>{`Ajouter ${game.priceLabel} à la note`}</Button>
        <Button variant="outlined" sx={touch} disabled={busy} onClick={() => send(stay.reservationId, 'free')}>Offrir</Button>
      </Stack>
    );
  } else {
    body = (
      <Stack spacing={1}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <GamePhoto src={game.photo} />
          <Typography sx={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{game.name}</Typography>
          <Button sx={touch} disabled={busy} onClick={() => setGameId(null)}>Changer</Button>
        </Box>
        <Typography variant="subtitle2">À qui ? Les clients sur place</Typography>
        {view.stays.length === 0 && <Typography color="text.secondary">Aucun client sur place.</Typography>}
        <List disablePadding>
          {view.stays.map((s) => <Pick key={s.reservationId} primary={s.guestName} secondary={s.lodgingName} disabled={busy} onClick={() => toStay(s)} />)}
        </List>
      </Stack>
    );
  }

  return (
    <FormDialog open onClose={onClose} title="Donner un jeu" maxWidth="xs" hideSubmit>
      <Stack spacing={1.5} sx={{ pt: 0.5 }}>
        {refusal && <Alert severity="error">{refusal}</Alert>}
        {body}
      </Stack>
    </FormDialog>
  );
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

  // Resolves to the server's refusal, or to nothing once done.
  const run = async (request) => {
    if (sending.current) return undefined;
    sending.current = true;
    setBusy(true);
    try {
      const { view: next, message, undoId } = await request();
      put(next);
      showSuccess(message, undoId ? { label: 'Annuler', onClick: () => act(undoId, 'undo') } : null);
      return undefined;
    } catch (err) {
      reload();
      return err.message || 'Le changement n’a pas pu être enregistré.';
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  async function act(id, action) {
    const refusal = await run(() => guestAppApi.gameLoanAction(id, action));
    if (refusal) showError(refusal);
  }
  const give = async (body) => {
    const refusal = await run(() => guestAppApi.giveGame(body));
    if (!refusal) setGiving(false);
    return refusal;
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
          <Button variant="contained" sx={touch} onClick={() => setGiving(true)}>Donner un jeu</Button>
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
      {giving && <GiveGameDialog view={view} busy={busy} give={give} onClose={() => setGiving(false)} />}
    </Card>
  );
}
