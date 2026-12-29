// SPDX-License-Identifier: GPL-2.0-only
import React, { useEffect, useId, useRef, useState } from 'react';
import { FileCategory, TransferProtocol } from '../lib/types';

export type GlowStage = 'idle' | 'receiving' | 'converging';

interface TransferGlowOverlayProps {
  stage: GlowStage;
  progress: number;
  speedLabel?: string;
  senderName: string;
  fileNames: string[];
  fileCategory: FileCategory;
  protocol: TransferProtocol;
  onConvergenceDone: () => void;
}

interface ConvergeParticle {
  startX: number;
  startY: number;
  ctrlX: number;
  ctrlY: number;
  delay: number;
  duration: number;
  size: number;
  color: string;
  alpha: number;
}

interface BurstSpark {
  angle: number;
  dist: number;
  size: number;
  color: string;
}

const AI_PALETTE = [
  '#FF375F',
  '#FF7E36',
  '#F7B500',
  '#0CC8A8',
  '#2E86FF',
  '#8254FF',
  '#E048EB',
];

function categoryShortLabel(cat: FileCategory): string {
  switch (cat) {
    case 'presentation':
      return 'PPT';
    case 'image':
      return 'IMG';
    case 'note':
      return '纪要';
    case 'video':
      return 'VID';
    default:
      return 'DOC';
  }
}

/**
 * Builds a closed rounded-rectangle SVG path starting at top-center going clockwise,
 * so `pathLength="100"` maps 0 -> 100 smoothly around all four window edges.
 */
function buildPerimeterPath(w: number, h: number, inset: number, radius: number): string {
  const x0 = inset;
  const y0 = inset;
  const x1 = Math.max(inset + 20, w - inset);
  const y1 = Math.max(inset + 20, h - inset);
  const r = Math.min(radius, (x1 - x0) / 4, (y1 - y0) / 4);
  const cx = (x0 + x1) / 2;

  return [
    `M ${cx} ${y0}`,
    `L ${x1 - r} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `L ${x1} ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `L ${x0 + r} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `L ${x0} ${y0 + r}`,
    `Q ${x0} ${y0} ${x0 + r} ${y0}`,
    `L ${cx} ${y0}`,
    'Z',
  ].join(' ');
}

/** Samples a perimeter coordinate at normalized t in [0, 1) starting from top-center going clockwise. */
function sampleClockwiseFromTopCenter(t: number, w: number, h: number, inset: number): [number, number] {
  const iw = Math.max(10, w - inset * 2);
  const ih = Math.max(10, h - inset * 2);
  const perim = 2 * (iw + ih);
  const halfTop = iw / 2;
  let d = (((t % 1) + 1) % 1) * perim;

  if (d < halfTop) return [inset + halfTop + d, inset];
  d -= halfTop;
  if (d < ih) return [w - inset, inset + d];
  d -= ih;
  if (d < iw) return [w - inset - d, h - inset];
  d -= iw;
  if (d < ih) return [inset, h - inset - d];
  d -= ih;
  return [inset + d, inset];
}

export const TransferGlowOverlay: React.FC<TransferGlowOverlayProps> = ({
  stage,
  progress,
  speedLabel,
  senderName,
  fileNames,
  fileCategory,
  protocol,
  onConvergenceDone,
}) => {
  const uid = useId().replace(/:/g, '');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const gradRef = useRef<SVGLinearGradientElement | null>(null);
  const doneCallbackRef = useRef(onConvergenceDone);
  doneCallbackRef.current = onConvergenceDone;

  // Silky 60fps interpolated progress so both the edge light beam and leading comet orb glide without stepping
  const targetPctRef = useRef(progress);
  targetPctRef.current = Math.max(2, Math.min(100, progress));
  const smoothPctRef = useRef(Math.max(2, Math.min(100, progress)));
  const [smoothPct, setSmoothPct] = useState(() => Math.max(2, Math.min(100, progress)));

  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 460,
    h: typeof window !== 'undefined' ? window.innerHeight : 680,
  }));
  const [materializeVisible, setMaterializeVisible] = useState(false);

  useEffect(() => {
    if (stage === 'idle') return;
    const updateSize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [stage]);

  // Stage 1: Frame-locked exponential smoothing for fluid 60fps perimeter beam & comet orb motion
  useEffect(() => {
    if (stage !== 'receiving') {
      if (stage === 'converging') {
        smoothPctRef.current = 100;
        setSmoothPct(100);
      } else {
        smoothPctRef.current = 4;
        setSmoothPct(4);
      }
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      smoothPctRef.current = targetPctRef.current;
      setSmoothPct(targetPctRef.current);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let angle = 0;

    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      // Zero-rerender chromatic spectrum rotation directly on SVG gradient (Apple Intelligence shimmer)
      angle = (angle + dt * 52) % 360;
      if (gradRef.current) {
        gradRef.current.setAttribute('gradientTransform', `rotate(${angle.toFixed(1)} 0.5 0.5)`);
      }

      const target = targetPctRef.current;
      const cur = smoothPctRef.current;
      const factor = 1 - Math.exp(-dt * 11.5);
      const next = Math.abs(target - cur) < 0.08 ? target : cur + (target - cur) * factor;

      if (Math.abs(next - cur) > 0.02) {
        smoothPctRef.current = next;
        setSmoothPct(next);
      }
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [stage]);

  // Stage 2: 60fps Canvas harmonic particle vortex from all 4 window edges -> luminous core -> Liquid Glass file card
  useEffect(() => {
    if (stage !== 'converging') {
      setMaterializeVisible(false);
      return;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setMaterializeVisible(true);
      const quickTimer = window.setTimeout(() => {
        doneCallbackRef.current();
      }, 240);
      return () => window.clearTimeout(quickTimer);
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cx = w / 2;
    const cy = h / 2;
    const particleCount = 84;
    const particles: ConvergeParticle[] = [];

    for (let i = 0; i < particleCount; i++) {
      const frac = i / particleCount;
      const [sx, sy] = sampleClockwiseFromTopCenter(frac + (Math.random() - 0.5) * 0.012, w, h, 6);
      const dx = cx - sx;
      const dy = cy - sy;
      // Harmonic vortex curve: alternating gentle spiral pull into center
      const swirl = (i % 2 === 0 ? 1 : -1) * (0.28 + Math.random() * 0.22);
      const ctrlX = sx + dx * 0.44 - dy * swirl;
      const ctrlY = sy + dy * 0.44 + dx * swirl;

      particles.push({
        startX: sx,
        startY: sy,
        ctrlX,
        ctrlY,
        // Gentle wave detachment around the perimeter for silky fluid motion
        delay: (Math.sin(frac * Math.PI * 4) * 0.5 + 0.5) * 140 + Math.random() * 60,
        duration: 580 + Math.random() * 210,
        size: 3 + Math.random() * 3.4,
        color: AI_PALETTE[i % AI_PALETTE.length],
        alpha: 0.9 + Math.random() * 0.1,
      });
    }

    const sparks: BurstSpark[] = Array.from({ length: 22 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 22 + (Math.random() - 0.5) * 0.12,
      dist: 66 + Math.random() * 68,
      size: 2.5 + Math.random() * 2.4,
      color: AI_PALETTE[i % AI_PALETTE.length],
    }));

    const TOTAL_MS = 1420;
    const MATERIALIZE_MS = 760;
    let materialized = false;
    let rafId = 0;
    const startTime = performance.now();

    const frame = (now: number) => {
      const elapsed = now - startTime;
      const globalT = Math.min(1, elapsed / TOTAL_MS);

      ctx.clearRect(0, 0, w, h);

      // Soft translucent studio veil so glowing prismatic streams stand out crisply on pure white
      const veilAlpha =
        globalT < 0.78 ? Math.min(0.32, globalT * 0.85) : Math.max(0, (1 - globalT) * 1.45);
      if (veilAlpha > 0.004) {
        ctx.fillStyle = `rgba(15, 20, 32, ${veilAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';

      let arrivedEnergy = 0;
      for (const p of particles) {
        const localMs = elapsed - p.delay;
        if (localMs < 0) continue;
        const u = Math.min(1, localMs / p.duration);
        if (u >= 1) {
          arrivedEnergy += 1;
          continue;
        }
        // Smooth quintic-blended acceleration into central core
        const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        const inv = 1 - ease;
        const x = inv * inv * p.startX + 2 * inv * ease * p.ctrlX + ease * ease * cx;
        const y = inv * inv * p.startY + 2 * inv * ease * p.ctrlY + ease * ease * cy;

        const prevEase = Math.max(0, ease - 0.15);
        const pinv = 1 - prevEase;
        const px = pinv * pinv * p.startX + 2 * pinv * prevEase * p.ctrlX + prevEase * prevEase * cx;
        const py = pinv * pinv * p.startY + 2 * pinv * prevEase * p.ctrlY + prevEase * prevEase * cy;

        const fade = u > 0.88 ? (1 - u) / 0.12 : Math.min(1, u / 0.1);

        const grad = ctx.createLinearGradient(px, py, x, y);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(1, p.color);
        ctx.strokeStyle = grad;
        ctx.globalAlpha = p.alpha * fade * 0.94;
        ctx.lineWidth = p.size * (0.78 + ease * 0.52);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();

        // Soft prismatic outer aura
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha * fade * 0.44;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 1.5, 0, Math.PI * 2);
        ctx.fill();

        // Pure luminous core dot
        ctx.fillStyle = '#FFFFFF';
        ctx.globalAlpha = p.alpha * fade;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 0.58, 0, Math.PI * 2);
        ctx.fill();
      }

      // Central iridescent singularity
      const energyRatio = Math.min(1, arrivedEnergy / (particleCount * 0.6));
      if (energyRatio > 0.02 && elapsed < 1260) {
        const coreFade =
          elapsed > MATERIALIZE_MS ? Math.max(0, 1 - (elapsed - MATERIALIZE_MS) / 440) : 1;
        const radius =
          30 + energyRatio * 88 + (elapsed > MATERIALIZE_MS ? (elapsed - MATERIALIZE_MS) * 0.1 : 0);
        const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
        core.addColorStop(0, `rgba(255, 255, 255, ${(0.96 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(0.32, `rgba(130, 84, 255, ${(0.72 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(0.65, `rgba(46, 134, 255, ${(0.38 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(1, 'rgba(255, 55, 95, 0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crystallization glass ripple + micro-sparks when file emblem materializes
      if (elapsed >= MATERIALIZE_MS) {
        if (!materialized) {
          materialized = true;
          setMaterializeVisible(true);
        }
        const bT = Math.min(1, (elapsed - MATERIALIZE_MS) / 560);
        const bEase = 1 - Math.pow(1 - bT, 3);
        const ringAlpha = Math.max(0, (1 - bT) * 0.85);

        ctx.strokeStyle = `rgba(255, 255, 255, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 2.8 * (1 - bT * 0.55);
        ctx.beginPath();
        ctx.arc(cx, cy, 24 + bEase * 118, 0, Math.PI * 2);
        ctx.stroke();

        // Secondary iridescent refraction echo ring
        ctx.strokeStyle = `rgba(130, 84, 255, ${(ringAlpha * 0.55).toFixed(3)})`;
        ctx.lineWidth = 1.6 * (1 - bT * 0.4);
        ctx.beginPath();
        ctx.arc(cx, cy, 16 + bEase * 84, 0, Math.PI * 2);
        ctx.stroke();

        for (const sp of sparks) {
          const sx = cx + Math.cos(sp.angle) * sp.dist * bEase;
          const sy = cy + Math.sin(sp.angle) * sp.dist * bEase;
          ctx.fillStyle = sp.color;
          ctx.globalAlpha = Math.max(0, (1 - bT) * 0.96);
          ctx.beginPath();
          ctx.arc(sx, sy, sp.size * (1 - bT * 0.5), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();

      if (elapsed < TOTAL_MS) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        doneCallbackRef.current();
      }
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [stage]);

  if (stage === 'idle') return null;

  const displayFloat = Math.max(2, Math.min(100, smoothPct));
  const displayPctInt = Math.round(displayFloat);
  const pathD = buildPerimeterPath(viewport.w, viewport.h, 4, 14);
  const [headX, headY] = sampleClockwiseFromTopCenter(displayFloat / 100, viewport.w, viewport.h, 4);
  const primaryName = fileNames[0] ?? '会议文件';
  const extraCount = fileNames.length > 1 ? ` 等 ${fileNames.length} 份` : '';

  return (
    <div
      className={`ai-transfer-overlay ${stage === 'converging' ? 'stage-converging' : 'stage-receiving'}`}
      aria-live="polite"
    >
      {/* Layer 1: Subtle Apple Intelligence Ambient Rim */}
      <div className="ai-edge-aura" aria-hidden="true" />

      {/* Layer 2: Silky 60fps Perimeter Progress Marquee SVG */}
      <svg
        className="ai-perimeter-svg"
        width={viewport.w}
        height={viewport.h}
        viewBox={`0 0 ${viewport.w} ${viewport.h}`}
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient ref={gradRef} id={`aiGrad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FF375F" />
            <stop offset="22%" stopColor="#FF7E36" />
            <stop offset="46%" stopColor="#0CC8A8" />
            <stop offset="70%" stopColor="#2E86FF" />
            <stop offset="90%" stopColor="#8254FF" />
            <stop offset="100%" stopColor="#FF375F" />
          </linearGradient>
          <filter id={`aiBloom-${uid}`} x="-16%" y="-16%" width="132%" height="132%">
            <feGaussianBlur stdDeviation="6.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Faint full-edge standby rail */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="2.4"
          strokeOpacity="0.16"
          strokeLinecap="round"
        />

        {/* Layer 1: Wide ambient Apple Intelligence edge bleed */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="16"
          strokeOpacity="0.34"
          strokeLinecap="round"
          strokeDasharray="100 100"
          strokeDashoffset={100 - displayFloat}
          filter={`url(#aiBloom-${uid})`}
        />

        {/* Layer 2: Vivid fluid prismatic progress ribbon */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="5.4"
          strokeLinecap="round"
          strokeDasharray="100 100"
          strokeDashoffset={100 - displayFloat}
        />

        {/* Layer 3: Crisp luminous specular core highlight along active progress */}
        <path
          d={pathD}
          pathLength={100}
          stroke="#FFFFFF"
          strokeOpacity="0.45"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeDasharray="100 100"
          strokeDashoffset={100 - displayFloat}
        />

        {/* Kinetic flowing marquee shimmer */}
        {stage === 'receiving' && (
          <path
            d={pathD}
            pathLength={100}
            stroke="#FFFFFF"
            strokeOpacity="0.88"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray="10 90"
            className="ai-marquee-runner"
          />
        )}

        {/* Frame-locked glowing leading comet orb */}
        {stage === 'receiving' && (
          <g className="ai-progress-head">
            <circle cx={headX} cy={headY} r="12" fill="#8254FF" fillOpacity="0.42" filter={`url(#aiBloom-${uid})`} />
            <circle cx={headX} cy={headY} r="6.8" fill="#2E86FF" fillOpacity="0.45" />
            <circle cx={headX} cy={headY} r="4.2" fill="#FFFFFF" />
          </g>
        )}
      </svg>

      {/* Bottom-edge Liquid Glass live progress capsule */}
      {stage === 'receiving' && (
        <div className="ai-progress-pill lg-surface" role="status">
          <span className="ai-spectrum-dot" aria-hidden="true" />
          <div className="ai-progress-pill-text">
            <span className="ai-progress-pill-title">
              {protocol === 'air-drop' ? 'AirDrop 投送中' : '互传接收中'} · {senderName}
            </span>
            <span className="ai-progress-pill-sub">
              {primaryName}
              {extraCount}
              {speedLabel ? ` · ${speedLabel}` : ''}
            </span>
          </div>
          <span className="ai-progress-pill-pct">{displayPctInt}%</span>
        </div>
      )}

      {/* Stage 2 Canvas: Spiral luminous particles converging from all 4 edges */}
      {stage === 'converging' && <canvas ref={canvasRef} className="ai-particle-canvas" aria-hidden="true" />}

      {/* Stage 2c: Liquid Glass Materialized File Emblem emerging from converged core */}
      {stage === 'converging' && materializeVisible && (
        <div className="ai-materialized-file lg-surface" role="status">
          <div className={`ai-materialized-badge ${fileCategory}`}>
            <span>{categoryShortLabel(fileCategory)}</span>
          </div>
          <div className="ai-materialized-name">
            {primaryName}
            {extraCount}
          </div>
          <div className="ai-materialized-sub">文件已凝聚就绪</div>
        </div>
      )}
    </div>
  );
};
