/**
 * EvChargingHomeLine — the « Prise VE » line of the home (specs/guest-app/guest-app-ev-charging.md rules 4, 13b), a `dashboard.status`
 * contribution: who the garage socket bills, its figures and one action opening `EvChargingDialog`.
 *
 * Drawn only when a stay in residence can pay or a guest is the payer. The staff push opens the home with `?prise-ve=1`: the dialog
 * opens, and the parameter is removed when it closes.
 * specs/guest-app/guest-app-ev-charge-request.md rules 8-9, 16: the stays asking for a charge and the question of a resumed one are said here;
 * `?prise-ve=1&sejour=<id>` preselects the stay that asked, `?prise-ve=reprise` opens the question.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import EvStationOutlinedIcon from '@mui/icons-material/EvStationOutlined';
import { ErrorAlert } from '../sdk';
import EvChargingDialog from './EvChargingDialog';
import useEvCharging from './useEvCharging';

const PARAM = 'prise-ve';
const STAY_PARAM = 'sejour';

export default function EvChargingHomeLine() {
  const { view, error, reload } = useEvCharging();
  const [searchParams, setSearchParams] = useSearchParams();
  // What the dialog was opened on: `{ preselectId?, ask? }`, null while closed.
  const [open, setOpen] = useState(null);
  const param = searchParams.get(PARAM);
  const asked = param === '1' || param === 'reprise';
  const request = view && view.requests && view.requests[0];
  const question = view && view.question;
  const relevant = Boolean(view && (question || (view.configured && (view.payer || view.candidates.length > 0 || request))));

  const clearParam = useCallback(() => {
    const next = new URLSearchParams(searchParams);
    next.delete(PARAM);
    next.delete(STAY_PARAM);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const known = Boolean(view);
  useEffect(() => {
    if (!asked || !known) return;
    if (relevant) setOpen({ preselectId: searchParams.get(STAY_PARAM) || undefined, ask: param === 'reprise' });
    else if (!open) clearParam();
  }, [asked, known, relevant, param]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    setOpen(null);
    if (asked) clearParam();
    reload();
  };

  if (!view) return error ? <ErrorAlert message="Impossible de lire la prise VE." onRetry={reload} sx={{ mb: 2 }} /> : null;

  const { payer, socket } = view;
  const details = relevant && socket && [payer && payer.energyLabel, payer && payer.amountLabel, socket.stateLabel].filter(Boolean).join(' · ');
  return (
    <>
      {relevant && (
        <Card component="section" aria-label="Prise VE" sx={{ mb: 2 }}>
          <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: { xs: 1.5, sm: 2 }, '&:last-child': { pb: { xs: 1.5, sm: 2 } } }}>
            <EvStationOutlinedIcon sx={{ color: socket && socket.vehicle === 'charging' && !socket.silent ? 'success.main' : 'text.secondary' }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" color="text.secondary">Prise VE</Typography>
              <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {payer ? `${payer.guestName} · ${payer.lodgingName}` : view.ownerLabel}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{details}</Typography>
              {(view.requests || []).map((r) => (
                <Typography key={r.reservationId} variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>{r.label}</Typography>
              ))}
              {question && (
                <Button onClick={() => setOpen({ ask: true })} sx={{ minHeight: 44, px: 0, textAlign: 'left', fontVariantNumeric: 'tabular-nums' }}>{question.label}</Button>
              )}
            </Box>
            {view.configured && (
              <Button onClick={() => setOpen({ preselectId: request ? request.reservationId : undefined })} sx={{ minHeight: 44, flexShrink: 0 }}>
                {payer ? 'Changer' : 'Facturer un séjour'}
              </Button>
            )}
          </CardContent>
        </Card>
      )}
      {open && <EvChargingDialog open {...open} onClose={close} onChanged={reload} />}
    </>
  );
}
