// G2 "Orman" palette, the same as the POS (Design artifact "Crumble POS
// Tasarım Planı", 2026-10-30). Green marks the main action, the selection
// and the active tab; no brown or yellow.
export const colors = {
  forest: '#1E3A2B',
  shiftOpen: '#4ADE80',
  shiftClosed: '#F87171',
  /** Yoğunluk Sakin → Çok yoğun (kullanıcı 2026-11-04: hafif sarımsı, yoğun koyu turuncu). */
  busy: ['#4ADE80', '#F5CF3D', '#EE6A1F', '#F05252'] as const,
  gaugeIdle: 'rgba(255,255,255,0.18)',
  forestChip: '#284836',
  forestInk: '#FFFFFF',
  forestMuted: '#B9CFC0',
  bg: '#F3F4F1',
  panel: '#FFFFFF',
  border: '#E0E3DD',
  line: '#EEF0EC',
  text: '#1C2420',
  muted: '#646E68',
  faint: '#8A938D',
  accent: '#2E6B47',
  accentSoft: '#EDF4EF',
  apply: '#DCE8E0',
  danger: '#B03A2E',
  dangerSoft: '#FBE9E6',
  info: '#33557A',
  infoSoft: '#E9EEF5',
  grey: '#5A615C',
  greySoft: '#F0F0ED',
  keyAlt: '#E9ECE7',
  ok: '#2E6B47',
  warn: '#B03A2E',
  /** Ödemesi alınmayan satışlar in Raporlar (2026-12-18). */
  unpaid: '#C2410C',
  upOnDark: '#9FE0B0',
  downOnDark: '#F2A79C',
};

/** Heatmap shades, quiet → busy. */
export const heat = ['#F0F2EE', '#DCE8E0', '#B9D3C2', '#86B596', '#4F8C64', '#2E6B47', '#1E3A2B'];

export const fonts = {
  regular: 'Manrope_500Medium',
  semibold: 'Manrope_600SemiBold',
  bold: 'Manrope_700Bold',
  heavy: 'Manrope_800ExtraBold',
  brand: 'Gloock_400Regular',
};
