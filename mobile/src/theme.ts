export const colors = {
  primary: '#0B5FFF',
  primaryDark: '#0847C2',
  primarySoft: '#E7EEFF',
  text: '#0F172A',
  muted: '#64748B',
  subtle: '#94A3B8',
  background: '#F5F7FB',
  card: '#FFFFFF',
  border: '#E2E8F0',
  danger: '#DC2626',
  dangerSoft: '#FDECEC',
  success: '#16A34A',
  successSoft: '#E8F7EE',
  warning: '#B45309',
  warningSoft: '#FFF6E0',
  white: '#FFFFFF',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;

export const font = {
  title: { fontSize: 26, fontWeight: '700' as const, color: colors.text },
  heading: { fontSize: 18, fontWeight: '600' as const, color: colors.text },
  body: { fontSize: 16, color: colors.text },
  small: { fontSize: 14, color: colors.muted },
  tiny: { fontSize: 12, color: colors.muted },
};

/** Distinct, high-contrast marker colours; a member keeps the same colour everywhere. */
export const memberPalette = [
  '#0B5FFF', '#E11D48', '#059669', '#D97706', '#7C3AED',
  '#0891B2', '#DB2777', '#65A30D', '#EA580C', '#4F46E5',
];
