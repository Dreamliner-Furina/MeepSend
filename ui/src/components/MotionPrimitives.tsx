// SPDX-License-Identifier: GPL-2.0-only
// Lightweight zero-dependency micro-interaction primitives crafted for low-spec Windows OPS touch boards.
// Design inspiration:
//   - SpotlightCard & ShinyBadge: React Bits (reactbits.dev)
//   - SlidingNumber & Layout Pill: Motion Primitives (motion-primitives.com)
//   - MovingBorder: Aceternity UI (ui.aceternity.com)
//   - TextureRim & Dynamic Island pill: Cult UI (cult-ui.com)
// Implemented purely with CSS compositor transforms & rAF-throttled custom properties (zero WebGL / blur bloat).

import React, { useRef } from 'react';

interface SpotlightCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  activeGlow?: boolean;
}

/**
 * Pointer-reactive spotlight card using rAF-throttled CSS custom properties
 * so moving the mouse/pen triggers zero React re-renders.
 */
export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  children,
  activeGlow = false,
  className = '',
  onPointerMove,
  onPointerLeave,
  ...rest
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const coordsRef = useRef({ x: 50, y: 50 });

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerMove?.(e);
    const el = cardRef.current;
    if (!el || e.pointerType === 'touch') return;
    const rect = el.getBoundingClientRect();
    coordsRef.current = {
      x: Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      y: Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100),
    };
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (cardRef.current) {
          cardRef.current.style.setProperty('--spot-x', `${coordsRef.current.x}%`);
          cardRef.current.style.setProperty('--spot-y', `${coordsRef.current.y}%`);
        }
      });
    }
  };

  const handleLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(e);
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  return (
    <div
      ref={cardRef}
      className={`spotlight-surface texture-rim ${activeGlow ? 'moving-glow-active' : ''} ${className}`.trim()}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      {...rest}
    >
      {children}
    </div>
  );
};

interface SlidingDigitProps {
  digit: number;
}

const SlidingDigit: React.FC<SlidingDigitProps> = ({ digit }) => (
  <span className="sliding-digit-window" aria-hidden="true">
    <span
      className="sliding-digit-reel"
      style={{ transform: `translate3d(0, -${digit * 1.25}em, 0)` }}
    >
      <span>0</span>
      <span>1</span>
      <span>2</span>
      <span>3</span>
      <span>4</span>
      <span>5</span>
      <span>6</span>
      <span>7</span>
      <span>8</span>
      <span>9</span>
    </span>
  </span>
);

/**
 * Pure CSS GPU vertical odometer for counters, volume readout, and transfer progress.
 */
export const SlidingNumber: React.FC<{ value: number; suffix?: string }> = ({ value, suffix = '' }) => {
  const safe = Math.max(0, Math.floor(value));
  const chars = String(safe).split('');

  return (
    <span className="sliding-number" aria-label={`${safe}${suffix}`}>
      {chars.map((ch, idx) => {
        const d = Number(ch);
        return Number.isNaN(d) ? (
          <span key={`c-${idx}`}>{ch}</span>
        ) : (
          <SlidingDigit key={`d-${chars.length - idx}`} digit={d} />
        );
      })}
      {suffix && <span>{suffix}</span>}
    </span>
  );
};

/**
 * Subtle metallic sheen chip inspired by React Bits ShinyText.
 */
export const ShinyBadge: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = '',
}) => <span className={`ui-chip ui-chip-primary shiny-chip ${className}`.trim()}>{children}</span>;
