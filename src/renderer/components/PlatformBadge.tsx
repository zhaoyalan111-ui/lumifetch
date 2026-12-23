import React from 'react';
import { PLATFORMS } from '@shared/platforms';
import type { PlatformId } from '@shared/types';

export const PlatformBadge: React.FC<{ platform: PlatformId; compact?: boolean }> = ({
  platform,
  compact = false,
}) => {
  const meta = PLATFORMS[platform] || PLATFORMS.other;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium tracking-tight"
      style={{
        backgroundColor: 'var(--bg-surface-hover)',
        border: '1px solid var(--border-hairline)',
        color: 'var(--text-secondary)',
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full shrink-0"
        style={{ backgroundColor: meta.color }}
      />
      <span>{compact ? meta.shortName : meta.name}</span>
    </span>
  );
};
