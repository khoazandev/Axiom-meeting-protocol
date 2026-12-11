export const CHART_COLORS = {
  primary: 'var(--primary)',
  success: 'var(--success)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
  muted: 'var(--text-muted)',
  grid: 'var(--border)',
  card: 'var(--bg-card)',
  text: 'var(--text-secondary)',
  info: '#0ea5e9',
  violet: '#8b5cf6',
} as const;

export const CHART_PALETTE = [
  CHART_COLORS.primary,
  CHART_COLORS.success,
  CHART_COLORS.warning,
  CHART_COLORS.danger,
  CHART_COLORS.info,
  CHART_COLORS.violet,
];

export const AXIS_TICK = { fontSize: 11, fill: CHART_COLORS.text };

export const TOOLTIP_STYLE = {
  background: CHART_COLORS.card,
  border: `1px solid ${CHART_COLORS.grid}`,
  borderRadius: 8,
  fontSize: 12,
  color: 'var(--foreground)',
};
