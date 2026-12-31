// The cover of a game in the staff lists; a die while it has none.
import React from 'react';
import { Avatar } from '@mui/material';
import CasinoOutlinedIcon from '@mui/icons-material/CasinoOutlined';

export default function GamePhoto({ src, size = 48 }) {
  return (
    <Avatar variant="rounded" src={src || undefined} alt="" sx={{ width: size, height: size }}>
      <CasinoOutlinedIcon fontSize="small" />
    </Avatar>
  );
}
