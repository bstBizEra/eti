// Colours from DESIGN.md (the web's design tokens). Keep names aligned with DESIGN.md so a
// later shared token file can replace this one.
export const colors = {
  primary: '#086b58',
  deepTeal: '#073e3b',
  mint: '#d7f1e8',
  ink: '#223a3a',
  muted: '#455a50',
  canvas: '#f5f7f6',
  surface: '#ffffff',
  line: '#e1e8e4',
  danger: '#a52b28',
  dangerBackground: '#fbeeee',
  heroText: '#f5faf1',
  heroMuted: '#b3cfc4',
  badgeDemoColor: '#53635c',
  badgeDemoBackground: '#edf1ef',
  badgeDemoOutline: '#7c9186',
  demoStripBackground: '#fcf4dd',
  demoStripColor: '#796332',
  demoStripBorder: '#eee4c7',
  noticeBackground: '#f6f5e9',
  noticeBorder: '#e7e4ca',
  noticeColor: '#6a622e',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

/**
 * Noto Sans Lao (bundled with the app from @expo-google-fonts/noto-sans-lao, so it works
 * offline) for Lao text; the platform font for English, as the web falls back to system-ui.
 */
export const fonts = {
  lao: 'NotoSansLao_400Regular',
  laoBold: 'NotoSansLao_700Bold',
} as const;
