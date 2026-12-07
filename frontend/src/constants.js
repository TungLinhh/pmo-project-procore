// Constants per spec mục 35: Global Status Language
// These are the ONLY allowed status names. Don't add others.

export const HEALTH = {
  ON_TRACK: 'ON TRACK',
  WATCH: 'WATCH',
  BEHIND: 'BEHIND',
  CRITICAL: 'CRITICAL',
};

// Health colors (mục 42 - exception first)
export const HEALTH_COLORS = {
  [HEALTH.ON_TRACK]: { bg: '#e6f4ea', fg: '#1e8e3e', icon: '✓' },
  [HEALTH.WATCH]: { bg: '#fff8e1', fg: '#b06000', icon: '⚠' },
  [HEALTH.BEHIND]: { bg: '#fce8e6', fg: '#c5221f', icon: '⚠' },
  [HEALTH.CRITICAL]: { bg: '#fce8e6', fg: '#c5221f', icon: '🔴' },
};
