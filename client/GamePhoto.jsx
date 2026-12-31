// The cover of a game in the staff lists; a die while it has none.
import React from 'react';
import { Box } from '@mui/material';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';

export default function GamePhoto({ src, size = 48 }) {
  return (
    <Box
      sx={{
        width: size, height: size, flexShrink: 0, borderRadius: '8px', overflow: 'hidden', bgcolor: 'action.hover', color: 'text.secondary', display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      {src ? <Box component="img" src={src} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <CasinoOutlinedIcon fontSize="small" />}
    </Box>
  );
}
