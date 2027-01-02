/**
 * GiveGamesDialog — « Donner des jeux » (specs/guest-app/guest-app-game-library.md rules 16, 38, 41-43): the games ticked, then the guest, then — when
 * the server asks (`422 BILLING_REQUIRED`) — how the paid ones are settled. The names, prices and total are the server's.
 *
 * Props: `view` (`GET /api/guest-app/game-loans`), `busy`, `give(body)` (resolves to the refusal's error, or to nothing), `onClose`.
 */
import React, {
  useEffect, useLayoutEffect, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, List, ListItemButton, ListItemText, Stack, TextField, Typography,
} from '@mui/material';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import { FormDialog } from '../sdk';
import GamePhoto from './GamePhoto';

// A step puts its buttons where the finger just was: the second tap of a double tap answers nothing.
const DOUBLE_TAP_MS = 400;
const touch = { minHeight: 44 };
const row = {
  minHeight: 56, gap: 1.5, px: 1, borderRadius: 1,
};
const figures = { fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' };
const plain = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const counted = (n, one) => `${n} ${one}${n > 1 ? 'x' : ''}`;

function Recalled({ photo, name, priceLabel }) {
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
      <GamePhoto src={photo} size={44} />
      <ListItemText primary={name} secondary={priceLabel} sx={figures} />
    </Box>
  );
}

const Recall = ({ label, games }) => (
  <Box component="ul" aria-label={label} sx={{ listStyle: 'none', m: 0, p: 0 }}>
    {games.map((g) => <Recalled key={g.id} photo={g.photo} name={g.name} priceLabel={g.priceLabel} />)}
  </Box>
);

export default function GiveGamesDialog({ view, busy, give, onClose }) {
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState([]);
  const [step, setStep] = useState('games');
  // The server's question on the paid games, for the guest it was asked about.
  const [asked, setAsked] = useState(null);
  const [refusal, setRefusal] = useState(null);
  const top = useRef(null);
  const drawnAt = useRef(0);
  // A ticked game gone from the view stays in the gift, as last seen: the server refuses it by its name (rule 42), nothing is dropped in silence.
  const chosen = ticked.map((t) => view.games.find((g) => g.id === t.id) || { ...t, freeLabel: 'Plus proposé', free: 0 });
  const isTicked = (id) => ticked.some((t) => t.id === id);
  const stay = asked && view.stays.find((s) => s.reservationId === asked.reservationId);
  let current = step;
  if (!chosen.length) current = 'games';
  else if (step === 'settle' && !stay) current = 'guest';
  const gone = chosen.filter((c) => !view.games.some((g) => g.id === c.id));
  const found = [...gone, ...view.games].filter((g) => plain(g.name).includes(plain(search)));

  // A step, a question or a refusal is read from its start, wherever the list was scrolled. Ticking a game, which clears the refusal, moves nothing.
  const toTop = () => { if (top.current) top.current.parentElement.scrollTop = 0; };
  useEffect(toTop, [current, asked]);
  useEffect(() => { if (refusal) toTop(); }, [refusal]);
  useLayoutEffect(() => { drawnAt.current = Date.now(); }, [current, asked]);
  const once = (gesture) => () => { if (Date.now() - drawnAt.current >= DOUBLE_TAP_MS) gesture(); };

  const go = (next) => { setRefusal(null); setStep(next); };
  const toggle = (game) => {
    go('games');
    setTicked((list) => (list.some((t) => t.id === game.id) ? list.filter((t) => t.id !== game.id) : [...list, game]));
  };

  const send = async (reservationId, billing) => {
    setRefusal(null);
    const error = await give({
      gameIds: chosen.map((g) => g.id),
      reservationId,
      ...(billing && { billing }),
      ...(billing === 'note' && { acceptedTotalCents: asked.toSettle.totalCents }),
    });
    if (!error) return;
    if (error.code === 'BILLING_REQUIRED' && error.toSettle) {
      // Asked again after an answer: the total accepted was no longer the one to pay.
      setAsked({ reservationId, toSettle: error.toSettle, changed: Boolean(billing) });
      setStep('settle');
      return;
    }
    setRefusal(error.message || 'Le changement n’a pas pu être enregistré.');
    if (error.gameId) {
      setTicked((list) => list.filter((t) => t.id !== error.gameId));
      setStep('games');
    }
  };

  let body;
  if (current === 'games') {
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
          {found.map((g) => {
            const on = isTicked(g.id);
            return (
              <ListItemButton key={g.id} role="checkbox" aria-checked={on} selected={on} disabled={!on && g.free < 1} onClick={() => toggle(g)} sx={{ ...row, mb: 0.5 }}>
                {on ? <CheckBoxIcon color="primary" /> : <CheckBoxOutlineBlankIcon sx={{ color: 'text.secondary' }} />}
                <GamePhoto src={g.photo} size={44} />
                <ListItemText primary={g.name} secondary={[g.freeLabel, g.priceLabel].filter(Boolean).join(' · ')} sx={figures} />
              </ListItemButton>
            );
          })}
        </List>
      </Stack>
    );
  } else if (current === 'guest') {
    body = (
      <Stack spacing={1}>
        <Recall label="Jeux choisis" games={chosen} />
        <Button sx={{ ...touch, alignSelf: 'flex-start' }} disabled={busy} onClick={once(() => go('games'))}>Changer les jeux</Button>
        <Typography variant="subtitle2">À qui ? Les clients sur place</Typography>
        {view.stays.length === 0 && <Typography color="text.secondary">Aucun client sur place.</Typography>}
        <List disablePadding>
          {view.stays.map((s) => (
            <ListItemButton key={s.reservationId} disabled={busy} onClick={once(() => send(s.reservationId))} sx={row}>
              <ListItemText primary={s.guestName} secondary={s.lodgingName} sx={figures} />
            </ListItemButton>
          ))}
        </List>
      </Stack>
    );
  } else {
    const { games, totalLabel } = asked.toSettle;
    body = (
      <Stack spacing={1.5}>
        {asked.changed && <Alert severity="warning">Le total a changé : voici le nouveau.</Alert>}
        <Typography sx={figures}>{`${counted(games.length, 'jeu')} payant${games.length > 1 ? 's' : ''} pour ${stay.guestName}.`}</Typography>
        <Recall label="Jeux payants" games={games.map((g) => ({ ...g, photo: view.games.find((v) => v.id === g.id)?.photo ?? null }))} />
        <Button variant="contained" sx={touch} disabled={busy} onClick={once(() => send(stay.reservationId, 'note'))}>{`Ajouter ${totalLabel} à la note`}</Button>
        <Button variant="outlined" sx={touch} disabled={busy} onClick={once(() => send(stay.reservationId, 'free'))}>Offrir</Button>
        <Button sx={touch} disabled={busy} onClick={once(() => go('guest'))}>Changer de client</Button>
      </Stack>
    );
  }

  return (
    <FormDialog
      open
      onClose={once(onClose)}
      title="Donner des jeux"
      maxWidth="xs"
      hideSubmit={current !== 'games'}
      submitLabel={chosen.length ? `Choisir le client · ${counted(chosen.length, 'jeu')}` : 'Choisir le client'}
      submitDisabled={!chosen.length}
      onSubmit={() => go('guest')}
    >
      <Stack ref={top} spacing={1.5} sx={{ pt: 0.5 }}>
        {refusal && <Alert severity="error">{refusal}</Alert>}
        {body}
      </Stack>
    </FormDialog>
  );
}
