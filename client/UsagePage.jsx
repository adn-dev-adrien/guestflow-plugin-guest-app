/**
 * UsagePage — « Utilisation de l'appli » (specs/guest-app/guest-app-usage.md rule 13): over whole months, how many stays opened the guest
 * app, the screens and contents they saw, and each stay with what it opened. Every figure and label comes from `GET /api/guest-app/usage`;
 * the page only renders. Admin only (`index.js`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Card, CardContent, Collapse, Stack, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { Link as RouterLink } from 'react-router';
import {
  EmptyState, ErrorAlert, LoadingState, PageActionBar, StatusBadge, TableCard, withFrom,
} from '../sdk';
import guestAppApi from './guestAppApi';

const PERIODS = [{ value: 1, label: 'Ce mois' }, { value: 3, label: '3 mois' }, { value: 12, label: '12 mois' }];
const EMPTY = 'Aucune visite sur cette période.';

function Section({ title, children }) {
  return (
    <Card variant="outlined">
      <CardContent>
        <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, mb: 1.5 }}>{title}</Typography>
        {children}
      </CardContent>
    </Card>
  );
}

function Line({ label, hint, value }) {
  return (
    <Box component="li" sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, py: 0.5 }}>
      <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        {label}
        {hint ? <Typography component="span" variant="caption" color="text.secondary">{` · ${hint}`}</Typography> : null}
      </Typography>
      {value ? <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography> : null}
    </Box>
  );
}

const List = ({ children }) => <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>{children}</Box>;

function ExpandButton({ open, guest, onClick }) {
  return (
    <Button
      size="small"
      onClick={onClick}
      aria-expanded={open}
      aria-label={`Contenus ouverts par ${guest}`}
      endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />}
      sx={{ minHeight: 44, minWidth: 44 }}
    >
      Détail
    </Button>
  );
}

function Detail({ stay }) {
  return (
    <Box sx={{ py: 1 }}>
      {stay.screensLabel ? <Typography variant="body2" sx={{ mb: 0.5 }}>{`Écrans : ${stay.screensLabel}`}</Typography> : null}
      {stay.contents.length
        ? <List>{stay.contents.map((c) => <Line key={c.key} label={c.label} hint={c.screenLabel} value={c.countLabel} />)}</List>
        : <Typography variant="body2" color="text.secondary">Aucun contenu ouvert.</Typography>}
    </Box>
  );
}

const ficheButton = (stay) => (
  <Button component={RouterLink} to={withFrom(stay.fichePath, '/utilisation-app')} size="small" startIcon={<OpenInNewIcon fontSize="small" />} sx={{ minHeight: 44, whiteSpace: 'nowrap' }}>
    Voir la fiche
  </Button>
);

const visits = (stay) => (stay.opened ? stay.visitsLabel : <StatusBadge status="neutral" label={stay.visitsLabel} />);

function Stays({ stays }) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [openKey, setOpenKey] = useState(null);
  const toggle = (key) => setOpenKey((current) => (current === key ? null : key));

  if (isMobile) {
    return (
      <Stack spacing={1.5}>
        {stays.map((stay) => (
          <Card key={stay.key} variant="outlined">
            <CardContent sx={{ overflowWrap: 'anywhere' }}>
              <Typography variant="body1" sx={{ fontWeight: 700 }}>{stay.guest}</Typography>
              <Typography variant="body2" color="text.secondary">{`${stay.lodging} · ${stay.datesLabel}`}</Typography>
              <Box sx={{ mt: 0.75 }}>{visits(stay)}</Box>
              {stay.lastVisitLabel ? <Typography variant="body2">{`Dernière visite : ${stay.lastVisitLabel}`}</Typography> : null}
              <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', justifyContent: 'space-between', mt: 1 }}>
                {stay.opened ? <ExpandButton open={openKey === stay.key} guest={stay.guest} onClick={() => toggle(stay.key)} /> : <span />}
                {ficheButton(stay)}
              </Stack>
              <Collapse in={openKey === stay.key} unmountOnExit><Detail stay={stay} /></Collapse>
            </CardContent>
          </Card>
        ))}
      </Stack>
    );
  }

  return (
    <TableCard>
      <TableHead>
        <TableRow>
          {['Client', 'Logement', 'Dates', 'Visites', 'Dernière visite', 'Écrans vus', ''].map((head, i) => <TableCell key={head || i}>{head}</TableCell>)}
        </TableRow>
      </TableHead>
      <TableBody>
        {stays.map((stay) => (
          <React.Fragment key={stay.key}>
            <TableRow>
              <TableCell sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{stay.guest}</TableCell>
              <TableCell>{stay.lodging}</TableCell>
              <TableCell>{stay.datesLabel}</TableCell>
              <TableCell>{visits(stay)}</TableCell>
              <TableCell>{stay.lastVisitLabel}</TableCell>
              <TableCell>{stay.screensLabel}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                {stay.opened ? <ExpandButton open={openKey === stay.key} guest={stay.guest} onClick={() => toggle(stay.key)} /> : null}
                {ficheButton(stay)}
              </TableCell>
            </TableRow>
            {openKey === stay.key ? (
              <TableRow><TableCell colSpan={7}><Detail stay={stay} /></TableCell></TableRow>
            ) : null}
          </React.Fragment>
        ))}
      </TableBody>
    </TableCard>
  );
}

function Report({ data }) {
  const { summary, screens, contents, stays } = data;
  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {[
          [summary.openedLabel, 'séjours ont ouvert l’appli', summary.openedShare],
          [summary.medianLabel, 'visites par séjour (médiane)'],
        ].map(([value, label, share]) => (
          <Card key={label} variant="outlined">
            <CardContent>
              <Typography variant="h5" component="p" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{share ? `${value} (${share})` : value}</Typography>
              <Typography variant="body2" color="text.secondary">{label}</Typography>
            </CardContent>
          </Card>
        ))}
      </Box>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, alignItems: 'start' }}>
        <Section title="Écrans">
          <List>
            {screens.map((screen) => (
              <Box component="li" key={screen.key} sx={{ py: 0.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
                  <Typography variant="body2">{screen.label}</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{screen.valueLabel}</Typography>
                </Box>
                <Box aria-hidden="true" sx={{ height: 6, borderRadius: 3, bgcolor: 'action.hover', overflow: 'hidden' }}>
                  <Box sx={{ height: '100%', width: `${screen.ratio * 100}%`, bgcolor: 'primary.main' }} />
                </Box>
              </Box>
            ))}
          </List>
        </Section>
        <Stack spacing={2}>
          <Section title="Contenus les plus ouverts">
            {contents.opened.length
              ? <List>{contents.opened.map((c) => <Line key={c.key} label={c.label} hint={c.screenLabel} value={c.valueLabel} />)}</List>
              : <Typography variant="body2" color="text.secondary">Aucun contenu ouvert.</Typography>}
          </Section>
          <Section title="Jamais ouverts">
            {contents.unopened.length
              ? <List>{contents.unopened.map((c) => <Line key={c.key} label={c.label} hint={c.screenLabel} />)}</List>
              : <Typography variant="body2" color="text.secondary">Tout a été ouvert.</Typography>}
          </Section>
        </Stack>
      </Box>

      {stays.length ? (
        <Box>
          <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 700, mb: 1.5 }}>Séjours</Typography>
          <Stays stays={stays} />
        </Box>
      ) : null}
    </Stack>
  );
}

export default function UsagePage() {
  const [months, setMonths] = useState(1);
  const [state, setState] = useState({ data: null, error: null });

  const load = useCallback(() => {
    let current = true;
    setState({ data: null, error: null });
    guestAppApi.getUsage(months).then(
      (data) => { if (current) setState({ data, error: null }); },
      (error) => { if (current) setState({ data: null, error }); },
    );
    return () => { current = false; };
  }, [months]);
  useEffect(load, [load]);

  const { data, error } = state;
  return (
    <Box>
      <PageActionBar title="Utilisation de l’appli" />
      <Box sx={{ mt: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
          <ToggleButtonGroup exclusive value={months} onChange={(event, next) => { if (next) setMonths(next); }} aria-label="Période">
            {PERIODS.map((p) => <ToggleButton key={p.value} value={p.value} sx={{ minHeight: 44, flex: { xs: 1, sm: 'none' } }}>{p.label}</ToggleButton>)}
          </ToggleButtonGroup>
          {data?.since ? <Typography variant="body2" color="text.secondary">{data.since}</Typography> : null}
        </Stack>
        {error ? <ErrorAlert message={error.message} onRetry={load} /> : null}
        {!error && !data ? <LoadingState /> : null}
        {data ? (data.summary ? <Report data={data} /> : <EmptyState message={EMPTY} />) : null}
      </Box>
    </Box>
  );
}
