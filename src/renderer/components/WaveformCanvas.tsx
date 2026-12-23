import React, { useEffect, useRef, useState } from 'react';
import { formatTimestampMs } from '@shared/platforms';
import type { AudioHighlightSegment } from '@shared/music';

interface WaveformCanvasProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  highlights: AudioHighlightSegment[];
  clipStart?: number;
  clipEnd?: number;
  onSeek: (sec: number) => void;
  onSelectRange?: (startSec: number, endSec: number) => void;
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  duration,
  currentTime,
  highlights,
  clipStart,
  clipEnd,
  onSeek,
  onSelectRange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverSec, setHoverSec] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);
  const dragRef = useRef<{ active: boolean; startX: number; startSec: number; moved: boolean }>({
    active: false,
    startX: 0,
    startSec: 0,
    moved: false,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(200, Math.floor(rect.width));
      const height = 104;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      const isLight = document.documentElement.classList.contains('light');
      const unplayedColor = isLight ? 'rgba(100, 110, 128, 0.34)' : 'rgba(156, 163, 175, 0.28)';
      const playedColor = isLight ? '#B96A04' : '#F2A227';
      const highlightFill = isLight ? 'rgba(185, 106, 4, 0.09)' : 'rgba(242, 162, 39, 0.11)';
      const highlightStroke = isLight ? 'rgba(185, 106, 4, 0.55)' : 'rgba(242, 162, 39, 0.58)';
      const clipFill = isLight ? 'rgba(2, 132, 199, 0.08)' : 'rgba(56, 189, 248, 0.10)';
      const clipStroke = isLight ? '#0284C7' : '#38BDF8';

      const safeDur = Math.max(duration || 1, 0.1);

      // 1. Draw auto/custom highlight (chorus) bands cleanly below top badge rail
      for (const hl of highlights) {
        const x1 = Math.max(0, (hl.startSec / safeDur) * width);
        const x2 = Math.min(width, (hl.endSec / safeDur) * width);
        if (x2 <= x1) continue;
        ctx.fillStyle = highlightFill;
        ctx.fillRect(x1, 22, x2 - x1, height - 24);
        ctx.fillStyle = highlightStroke;
        ctx.fillRect(x1, 22, x2 - x1, 2);
      }

      // 2. Draw active IN..OUT clip trim selection with crisp rail borders
      if (clipStart != null && clipEnd != null && clipEnd > clipStart) {
        const cx1 = Math.max(0, (clipStart / safeDur) * width);
        const cx2 = Math.min(width, (clipEnd / safeDur) * width);
        ctx.fillStyle = clipFill;
        ctx.fillRect(cx1, 0, cx2 - cx1, height);
        ctx.fillStyle = clipStroke;
        ctx.fillRect(cx1, 0, 2, height);
        ctx.fillRect(Math.max(cx1, cx2 - 2), 0, 2, height);
      }

      // 3. Draw mirrored waveform bars
      const data = peaks.length > 0 ? peaks : Array.from({ length: 120 }, () => 0.15);
      const count = data.length;
      const gap = 1.5;
      const barW = Math.max(1.2, (width - gap * (count - 1)) / count);
      const centerY = 22 + (height - 26) / 2;
      const maxAmp = (height - 34) / 2;
      const progressRatio = Math.max(0, Math.min(1, currentTime / safeDur));
      const progressX = progressRatio * width;

      for (let i = 0; i < count; i++) {
        const x = i * (barW + gap);
        const amp = Math.max(2.5, data[i] * maxAmp);
        ctx.fillStyle = x < progressX ? playedColor : unplayedColor;
        const rx = Math.min(barW / 2, 1.5);
        ctx.beginPath();
        ctx.roundRect(x, centerY - amp, barW, amp * 2, rx);
        ctx.fill();
      }

      // 4. Draw full-height DAW playhead with crisp top cap triangle
      const headX = Math.max(4, Math.min(width - 4, progressX));
      ctx.fillStyle = playedColor;
      ctx.fillRect(headX - 0.75, 7, 1.5, height - 7);
      ctx.beginPath();
      ctx.moveTo(headX - 4.5, 1);
      ctx.lineTo(headX + 4.5, 1);
      ctx.lineTo(headX, 8);
      ctx.closePath();
      ctx.fill();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [peaks, duration, currentTime, highlights, clipStart, clipEnd]);

  const calcSecFromEvent = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = rect.width > 0 ? x / rect.width : 0;
    return { x, sec: ratio * Math.max(duration || 0, 0) };
  };

  return (
    <div
      ref={containerRef}
      onMouseDown={(e) => {
        if (!duration || e.button !== 0) return;
        const { x, sec } = calcSecFromEvent(e);
        dragRef.current = { active: true, startX: x, startSec: sec, moved: false };
      }}
      onMouseMove={(e) => {
        if (!duration) return;
        const { x, sec } = calcSecFromEvent(e);
        setHoverX(x);
        setHoverSec(sec);
        if (dragRef.current.active && onSelectRange && Math.abs(x - dragRef.current.startX) >= 6) {
          dragRef.current.moved = true;
          const lo = Number(Math.min(dragRef.current.startSec, sec).toFixed(1));
          const hi = Number(Math.max(dragRef.current.startSec, sec).toFixed(1));
          if (hi - lo >= 0.3) {
            onSelectRange(lo, hi);
          }
        }
      }}
      onMouseUp={(e) => {
        if (!dragRef.current.active) return;
        const wasDrag = dragRef.current.moved;
        dragRef.current.active = false;
        dragRef.current.moved = false;
        if (!wasDrag && duration) {
          const { sec } = calcSecFromEvent(e);
          onSeek(sec);
        }
      }}
      onMouseLeave={() => {
        setHoverSec(null);
        dragRef.current.active = false;
        dragRef.current.moved = false;
      }}
      className="relative w-full h-[104px] rounded-xl overflow-hidden cursor-crosshair select-none"
      style={{
        backgroundColor: 'var(--bg-well)',
        border: '1px solid var(--border-hairline)',
      }}
      title="点击波形跳转试听，按住拖动可直接框选 IN–OUT 剪辑区间"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Highlight segment micro-labels */}
      {duration > 0 &&
        highlights.map((hl) => {
          const leftPct = Math.max(1, Math.min(82, (hl.startSec / duration) * 100));
          return (
            <span
              key={hl.id}
              className="absolute top-1 px-1.5 py-0.5 rounded text-[10px] font-medium pointer-events-none truncate max-w-[130px]"
              style={{
                left: `calc(${leftPct}% + 6px)`,
                backgroundColor: 'var(--bg-surface-elevated)',
                border: '1px solid var(--accent-ring)',
                color: 'var(--accent)',
              }}
            >
              {hl.label}
            </span>
          );
        })}

      {/* Hover cursor & timecode */}
      {hoverSec != null && (
        <>
          <div
            className="absolute top-0 bottom-0 w-px pointer-events-none"
            style={{ left: hoverX, backgroundColor: 'var(--border-strong)' }}
          />
          <div
            className="absolute bottom-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono-code tabular-nums pointer-events-none"
            style={{
              left: Math.min(Math.max(4, hoverX - 24), (containerRef.current?.clientWidth || 300) - 58),
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            {formatTimestampMs(hoverSec)}
          </div>
        </>
      )}
    </div>
  );
};
