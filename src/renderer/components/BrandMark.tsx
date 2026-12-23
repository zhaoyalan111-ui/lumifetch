import React from 'react';

export const BrandMark: React.FC<{ size?: number; className?: string }> = ({
  size = 24,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    className={className}
    aria-label="LumiFetch 拾光"
  >
    <defs>
      <linearGradient id="lf-bg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#1E222D" />
        <stop offset="100%" stopColor="#0C0E13" />
      </linearGradient>
      <linearGradient id="lf-amber" x1="25" y1="20" x2="45" y2="44" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFD275" />
        <stop offset="52%" stopColor="#F2A227" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
    </defs>
    <rect
      x="3"
      y="3"
      width="58"
      height="58"
      rx="15"
      fill="url(#lf-bg)"
      stroke="rgba(255,255,255,0.16)"
      strokeWidth="1.6"
    />
    <path d="M16 24V19C16 17.34 17.34 16 19 16H24" stroke="#E8EBF0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M40 16H45C46.66 16 48 17.34 48 19V24" stroke="#E8EBF0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M16 40V45C16 46.66 17.34 48 19 48H24" stroke="#E8EBF0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M48 40V45C48 46.66 46.66 48 45 48H40" stroke="#E8EBF0" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    <path
      d="M27.5 23.6C27.5 22.15 29.08 21.25 30.33 21.98L42.15 28.88C43.39 29.6 43.39 31.4 42.15 32.12L30.33 39.02C29.08 39.75 27.5 38.85 27.5 37.4V23.6Z"
      fill="url(#lf-amber)"
      transform="translate(0 1.5)"
    />
  </svg>
);
