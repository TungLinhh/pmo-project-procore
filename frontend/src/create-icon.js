import { createElement } from 'react';

export const createIcon = (path, viewBox = '0 0 16 16') => function Icon({ size = 16, strokeWidth = 1.5, className = '' }) {
  return createElement('svg', {
    width: size, height: size, viewBox, fill: 'none', stroke: 'currentColor',
    strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round', className,
    'aria-hidden': 'true',
  }, path);
};
