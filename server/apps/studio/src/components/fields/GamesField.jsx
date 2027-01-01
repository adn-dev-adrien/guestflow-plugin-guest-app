/**
 * `games` — the screen « Ludothèque » (specs/guest-app/guest-app-game-library.md rules 25-30): the list and the open game, side by side
 * from 1 100 px. Every edit writes the screen's draft, saved by the page bar; only the import writes at once. The server judges the values:
 * its refusals come back by path (`games.<index>.<field>`).
 */
import {
  useContext, useEffect, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, ButtonBase, IconButton, InputAdornment, Paper, TextField, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import DownloadIcon from '@mui/icons-material/Download';
import PublicIcon from '@mui/icons-material/Public';
import PublicOffIcon from '@mui/icons-material/PublicOff';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import EmptyState from '@guestflow/components/EmptyState';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import BilingualField from '../BilingualField';
import PhotoDrop from '../PhotoDrop';
import SortableList, { moveItem } from '../SortableList';
import TextEditor from '../blockEditors/TextEditor';
import { MediaContext, thumbOf } from '../MediaDialog';
import { api } from '../../services/api';

const KNOWN = ['name', 'mediaIds', 'kind', 'body', 'minAge', 'maxAge', 'minPlayers', 'maxPlayers', 'duration', 'copies', 'url', 'price', 'replacementPrice', 'published'];
const NAME_MAX = 80;
const DURATION_MAX = 20;

const idOf = (game) => game.id ?? game.key;
const titleOf = (game) => game.name.fr || 'Nouveau jeu';
const euros = (n) => (typeof n === 'number' ? n.toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' }) : null);

const SECTIONS = [
  { published: true, title: 'En ligne', Icon: PublicIcon, color: 'success.main' },
  { published: false, title: 'Brouillons', Icon: PublicOffIcon, color: 'text.secondary' },
];

let added = 0;
const blankGame = () => ({
  key: `new-${added += 1}`, id: null, name: { fr: '', en: '' }, body: { fr: '', en: '' }, mediaIds: [], kind: 'board', minAge: 6, maxAge: null,
  minPlayers: 2, maxPlayers: 4, duration: '30 min', copies: 1, url: '', price: null, replacementPrice: null, published: false,
});

/** What is typed, as the server takes it: empty is `null`, a comma is a point, anything else is sent as it is, for the server to refuse. */
const numberOf = (text) => {
  const t = text.trim();
  if (!t) return null;
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : t;
};

function NumberInput({
  label, value, onChange, error, decimal = false, placeholder, euro = false,
}) {
  const [text, setText] = useState(() => (value === null || value === undefined ? '' : String(value).replace('.', ',')));
  return (
    <TextField
      label={label}
      value={text}
      placeholder={placeholder}
      onChange={(e) => { setText(e.target.value); onChange(numberOf(e.target.value)); }}
      error={Boolean(error)}
      helperText={error}
      fullWidth
      slotProps={{
        htmlInput: { inputMode: decimal ? 'decimal' : 'numeric' },
        inputLabel: placeholder ? { shrink: true } : undefined,
        input: euro ? { endAdornment: <InputAdornment position="end">€</InputAdornment> } : undefined,
      }}
    />
  );
}

const Refusal = ({ message }) => (message ? <Typography variant="caption" color="error" sx={{ display: 'block' }}>{message}</Typography> : null);

const Thumb = ({ media, size = 48 }) => (
  <Box sx={{ width: size, height: size, flexShrink: 0, borderRadius: '8px', overflow: 'hidden', bgcolor: 'action.hover' }}>
    {media ? <Box component="img" src={thumbOf(media)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : null}
  </Box>
);

function GameEditor({
  game, mediaOf, errors, props, onChange, onRemove,
}) {
  const { limits, kinds } = props;
  const committed = game.committed || 0;
  const set = (key) => (value) => onChange({ [key]: value });
  const addPhotos = (medias) => onChange((current) => ({ mediaIds: [...new Set([...current.mediaIds, ...medias.map((m) => m.id)])].slice(0, limits.photos) }));
  const number = (key, label, extra) => (
    <Box data-field={key}><NumberInput label={label} value={game[key]} onChange={set(key)} error={errors[key]} {...extra} /></Box>
  );
  const grid = { display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(min(170px, 100%), 1fr))', alignItems: 'start' };
  return (
    <Paper variant="outlined" component="section" aria-label={titleOf(game)} sx={{ p: { xs: 1.5, sm: 2.5 }, display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2, minWidth: 0 }}>
      {Object.entries(errors).filter(([key]) => !KNOWN.includes(key)).map(([key, message]) => <ErrorAlert key={key} message={message} />)}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography component="h2" variant="sectionHeader" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{titleOf(game)}</Typography>
        <Box data-field="published">
          <ToggleButtonGroup exclusive size="small" aria-label="Visibilité" value={game.published} onChange={(e, value) => value !== null && set('published')(value)}>
            <ToggleButton value={false} sx={{ minHeight: 44 }}>Brouillon</ToggleButton>
            <ToggleButton value sx={{ minHeight: 44 }}>En ligne</ToggleButton>
          </ToggleButtonGroup>
          <Refusal message={errors.published} />
        </Box>
      </Box>

      <Box data-field="name">
        <BilingualField label="Nom" value={game.name} required maxLength={NAME_MAX} error={errors.name} onChange={set('name')} />
      </Box>

      <Box data-field="mediaIds" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>Photos</Typography>
        <SortableList
          items={game.mediaIds}
          getKey={(id) => id}
          label={(id) => `la photo ${game.mediaIds.indexOf(id) + 1}`}
          onMove={(from, to) => set('mediaIds')(moveItem(game.mediaIds, from, to))}
          renderItem={(id, { index, handle, up, down }) => (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              {handle}
              <Box sx={{ flex: 1 }}>
                <Thumb media={mediaOf(game, id)} size={64} />
                {index === 0 ? <Typography variant="caption" sx={{ color: 'text.secondary' }}>Couverture</Typography> : null}
              </Box>
              {up}
              {down}
              <Tooltip title="Retirer">
                <IconButton aria-label={`Retirer la photo ${index + 1}`} color="error" onClick={() => set('mediaIds')(game.mediaIds.filter((m) => m !== id))} sx={{ width: 44, height: 44 }}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          )}
        />
        <PhotoDrop label="Ajouter des photos" onAdd={addPhotos} disabled={game.mediaIds.length >= limits.photos} />
        <Refusal message={errors.mediaIds} />
      </Box>

      <Box data-field="kind">
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>Type</Typography>
        <ToggleButtonGroup exclusive size="small" aria-label="Type" value={game.kind} onChange={(e, value) => value !== null && set('kind')(value)} sx={{ flexWrap: 'wrap' }}>
          {kinds.map((k) => <ToggleButton key={k.key} value={k.key} sx={{ minHeight: 44 }}>{k.label}</ToggleButton>)}
        </ToggleButtonGroup>
        <Refusal message={errors.kind} />
      </Box>

      <Box data-field="body">
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>Présentation</Typography>
        <TextEditor data={{ html: game.body }} onChange={({ html }) => set('body')(html)} />
        <Refusal message={errors.body} />
      </Box>

      <Box sx={grid}>
        {number('minAge', 'Dès (ans)')}
        {number('maxAge', 'Jusqu’à (facultatif)')}
        {number('minPlayers', 'Joueurs, au moins')}
        {number('maxPlayers', 'Joueurs, au plus')}
        <Box data-field="duration">
          <TextField label="Durée" value={game.duration} onChange={(e) => set('duration')(e.target.value)} error={Boolean(errors.duration)} helperText={errors.duration} fullWidth slotProps={{ htmlInput: { maxLength: DURATION_MAX } }} />
        </Box>
        {number('copies', 'Exemplaires à emprunter')}
      </Box>

      <Box data-field="url">
        <TextField label="Adresse du jeu en ligne (facultatif)" value={game.url || ''} placeholder="https://" onChange={(e) => set('url')(e.target.value)} error={Boolean(errors.url)} helperText={errors.url} fullWidth slotProps={{ htmlInput: { inputMode: 'url', autoCapitalize: 'none', spellCheck: false } }} />
      </Box>

      <Box sx={grid}>
        {number('price', 'Prix pour le client (€)', { decimal: true, euro: true, placeholder: 'Gratuit' })}
        {game.copies > 0 ? number('replacementPrice', 'Prix de remplacement (€)', { decimal: true, euro: true, placeholder: 'Aucun' }) : null}
      </Box>

      <Box>
        <Button color="error" startIcon={<DeleteIcon />} disabled={committed > 0} onClick={onRemove} sx={{ minHeight: 44 }}>Retirer ce jeu</Button>
        {committed > 0 ? (
          <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>
            {committed > 1 ? `${committed} exemplaires sont réservés ou chez des clients.` : 'Un exemplaire est réservé ou chez un client.'}
          </Typography>
        ) : null}
      </Box>
    </Paper>
  );
}

export default function GamesField({
  field, value, onChange, error, errors = {}, ctx,
}) {
  const { library } = useContext(MediaContext);
  // A game removed stays in the draft, last and marked, until the save: the server removes only what is marked.
  const all = value || [];
  const games = all.filter((g) => !g.removed);
  const latest = useRef(games);
  latest.current = games;
  // A value this field did not write (cancel, save, import) restarts the inputs that keep the text as typed.
  const written = useRef(value);
  const generation = useRef(0);
  if (written.current !== value) { written.current = value; generation.current += 1; }
  const write = (next, gone = all.filter((g) => g.removed)) => {
    const draft = [...next, ...gone];
    written.current = draft;
    latest.current = next;
    onChange(draft);
  };

  // The open game is followed by identity. A new one gets its id and its alphabetical place from the save: it is the game of its
  // name that was not there before, then followed by that id.
  const [open, setOpen] = useState(null);
  const born = useRef({ id: null, name: '', before: new Set() });
  let index = open === null ? -1 : games.findIndex((g) => idOf(g) === open);
  if (index < 0 && typeof open === 'string') {
    const { id, name, before } = born.current;
    index = games.findIndex((g) => (id === null ? g.id !== null && !before.has(g.id) && g.name.fr === name : g.id === id));
  }
  const game = games[index] || null;
  if (game && typeof open === 'string') {
    born.current = game.id === null ? { id: null, name: game.name.fr.trim(), before: new Set(games.map((g) => g.id)) } : { ...born.current, id: game.id };
  }

  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [importError, setImportError] = useState(null);
  const [focus, setFocus] = useState(null);
  const file = useRef(null);
  const editor = useRef(null);
  const show = (next) => setOpen(idOf(next));

  const prefix = `${field.key}.`;
  const refusals = Object.entries(errors).filter(([path]) => path.startsWith(prefix)).map(([path, message]) => {
    const [at, name] = path.slice(prefix.length).split('.');
    return { at: Number(at), name, message };
  });
  const errorsOf = (at) => Object.fromEntries(refusals.filter((r) => r.at === at).map((r) => [r.name || '', r.message]));

  useEffect(() => {
    const first = refusals[0];
    if (!first || !games[first.at]) return;
    show(games[first.at]);
    setFocus({ name: first.name });
  }, [errors]); // eslint-disable-line react-hooks/exhaustive-deps
  // Side by side, the opened game shows from its top; stacked, it is below the list and comes to the screen. Before the focus, which scrolls to its field.
  useEffect(() => {
    if (open === null || !editor.current) return;
    editor.current.scrollTop = 0;
    if (window.matchMedia?.('(max-width: 1099.95px)').matches) editor.current.scrollIntoView?.({ block: 'start' });
  }, [open]);
  useEffect(() => {
    if (!focus) return;
    const target = editor.current?.querySelector(`[data-field="${focus.name}"]`);
    target?.querySelector('input:not([type="file"]), textarea, button:not(:disabled)')?.focus();
  }, [focus]);

  // A photo sent for a game reaches it, even when another one was opened meanwhile.
  const change = (id) => (patch) => write(latest.current.map((g) => (idOf(g) === id ? { ...g, ...(typeof patch === 'function' ? patch(g) : patch) } : g)));
  const add = () => {
    const blank = blankGame();
    write([...latest.current, blank]);
    setOpen(blank.key);
  };
  const remove = () => {
    setRemoving(false);
    write(latest.current.filter((g) => g !== game), [...all.filter((g) => g.removed), ...(game.id === null ? [] : [{ ...game, removed: true }])]);
    setOpen(null);
  };
  const importRecipe = async (archive) => {
    if (!archive) return;
    const form = new FormData();
    form.append('file', archive);
    setBusy(true);
    setNotice(null);
    setImportError(null);
    try {
      const { games: imported } = await api.importGames(form);
      await ctx.refresh();
      if (imported[0]) setOpen(imported[0].id);
      setNotice(imported.length > 1 ? `${imported.length} jeux importés en brouillon. À relire puis mettre en ligne.` : 'Jeu importé en brouillon. À relire puis mettre en ligne.');
    } catch (err) {
      setImportError(err);
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };

  const mediaOf = (of, id) => library.find((m) => m.id === id) || (of.media || []).find((m) => m.id === id) || null;

  return (
    // Nothing is edited while an import runs: a draft changed meanwhile would be kept without the imported games.
    <Box inert={busy} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 2, minWidth: 0 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
        <Button variant="outlined" startIcon={<AddIcon />} onClick={add} sx={{ minHeight: 44 }}>Ajouter un jeu</Button>
        {/* The import is written at once, the draft is not: saved first, so that « Enregistrer » cannot drop what was imported. */}
        <Button color="inherit" startIcon={<UploadFileIcon />} disabled={ctx.dirty || busy} onClick={() => file.current.click()} sx={{ minHeight: 44 }}>Importer</Button>
        <input ref={file} type="file" accept=".zip,application/zip" hidden aria-label="Importer" onChange={(e) => importRecipe(e.target.files && e.target.files[0])} />
        <Button component="a" href={field.props.exportUrl} download color="inherit" startIcon={<DownloadIcon />} disabled={!games.some((g) => g.id != null)} sx={{ minHeight: 44 }}>Exporter</Button>
        {ctx.dirty ? <Typography variant="caption" sx={{ color: 'text.secondary' }}>Enregistrer avant d’importer.</Typography> : null}
      </Box>
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
      {importError ? (
        <Alert severity="error" onClose={() => setImportError(null)}>
          {Array.isArray(importError.errors) ? (
            <>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>Import refusé</Typography>
              <Box component="ul" sx={{ m: 0, pl: 2, overflowWrap: 'anywhere' }}>
                {importError.errors.map((e) => <li key={`${e.path}:${e.message}`}>{e.path ? `${e.path} : ${e.message}` : e.message}</li>)}
              </Box>
            </>
          ) : importError.message}
        </Alert>
      ) : null}

      {games.length ? (
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          {`${games.length} ${games.length > 1 ? 'jeux' : 'jeu'}`}
        </Typography>
      ) : null}

      {!games.length ? <EmptyState message="Aucun jeu" actionLabel="Ajouter un jeu" onAction={add} /> : (
        <Box sx={{ display: 'grid', gap: 2, alignItems: 'start', gridTemplateColumns: 'minmax(0,1fr)', '@media (min-width:1100px)': { gridTemplateColumns: '270px minmax(0,1fr)' } }}>
          <Box sx={{ display: 'grid', gap: 2, minWidth: 0 }}>
            {SECTIONS.map(({
              published, title, Icon, color,
            }) => {
              // The refusals come back by the game's place in the whole list, not in its section.
              const rows = games.map((g, at) => ({ g, at })).filter(({ g }) => Boolean(g.published) === published);
              return (
                <Box key={title} component="section" aria-label={title} sx={{ minWidth: 0 }}>
                  <Typography component="h3" variant="body2" sx={{ fontWeight: 600, px: 0.75, pb: 0.5 }}>{`${title} · ${rows.length}`}</Typography>
                  <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                    {rows.map(({ g, at }) => (
                      <li key={idOf(g)}>
                        <ButtonBase
                          onClick={() => show(g)}
                          aria-current={g === game ? 'true' : undefined}
                          sx={{ display: 'flex', width: '100%', gap: 1, minHeight: 56, p: 0.75, borderRadius: 2, justifyContent: 'flex-start', textAlign: 'left', bgcolor: g === game ? 'action.selected' : undefined }}
                        >
                          <Thumb media={mediaOf(g, g.mediaIds[0])} />
                          <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere', color: refusals.some((e) => e.at === at) ? 'error.main' : undefined }}>{titleOf(g)}</Typography>
                            <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>
                              {[g.freeLabel, euros(g.price)].filter(Boolean).join(' · ')}
                            </Typography>
                          </Box>
                          <Icon aria-hidden="true" fontSize="small" sx={{ flexShrink: 0, color }} />
                        </ButtonBase>
                      </li>
                    ))}
                  </Box>
                </Box>
              );
            })}
          </Box>
          {/* Beside a long list, the open game stays in view and scrolls on its own; the padding keeps its shadow whole. */}
          <Box
            ref={editor}
            sx={{
              minWidth: 0,
              scrollMarginTop: 'var(--gf-page-bar-bottom, 140px)',
              '@media (min-width:1100px)': {
                position: 'sticky', top: 'calc(var(--gf-page-bar-bottom, 140px) + 8px)', maxHeight: 'calc(100dvh - var(--gf-page-bar-bottom, 140px) - 16px)', overflowY: 'auto', overscrollBehavior: 'contain', m: -1, p: 1,
              },
            }}
          >
            {game ? (
              <GameEditor
                key={`${idOf(game)}:${generation.current}`}
                game={game}
                mediaOf={mediaOf}
                errors={errorsOf(index)}
                props={field.props}
                onChange={change(idOf(game))}
                onRemove={() => setRemoving(true)}
              />
            ) : null}
          </Box>
        </Box>
      )}

      <ConfirmDialog
        open={removing}
        onClose={() => setRemoving(false)}
        onConfirm={remove}
        title="Retirer ce jeu ?"
        message={game ? `« ${titleOf(game)} » sera retiré à l’enregistrement.` : ''}
        confirmLabel="Retirer"
      />
    </Box>
  );
}
