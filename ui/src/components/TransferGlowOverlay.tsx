// SPDX-License-Identifier: GPL-2.0-only
import React, { useEffect, useId, useRef, useState } from 'react';
import { FileCategory, TransferProtocol } from '../lib/types';

export type GlowStage = 'idle' | 'receiving' | 'converging';

interface TransferGlowOverlayProps {
  stage: GlowStage;
  progress: number;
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
  '#FF3B6B',
  '#FF7A2F',
  '#F5B014',
  '#0FC8A8',
  '#2F88FF',
  '#8254FF',
  '#DF4EF2',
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
 * so `pathLength="100"` maps 0 -> 100 cleanly around all four window edges.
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
  senderName,
  fileNames,
  fileCategory,
  protocol,
  onConvergenceDone,
}) => {
  const uid = useId().replace(/:/g, '');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const doneCallbackRef = useRef(onConvergenceDone);
  doneCallbackRef.current = onConvergenceDone;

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

  // Stage 2: High-contrast Canvas particle vortex converging from all 4 window edges -> radiant core -> materialize file card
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
      }, 260);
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
    const particleCount = 72;
    const particles: ConvergeParticle[] = [];

    for (let i = 0; i < particleCount; i++) {
      const frac = i / particleCount;
      const [sx, sy] = sampleClockwiseFromTopCenter(frac + (Math.random() - 0.5) * 0.014, w, h, 7);
      const dx = cx - sx;
      const dy = cy - sy;
      // Tangential spiral curvature for graceful vortex pull into center
      const swirl = (i % 2 === 0 ? 1 : -1) * (0.3 + Math.random() * 0.24);
      const ctrlX = sx + dx * 0.44 - dy * swirl;
      const ctrlY = sy + dy * 0.44 + dx * swirl;

      particles.push({
        startX: sx,
        startY: sy,
        ctrlX,
        ctrlY,
        delay: (i % 9) * 22 + Math.random() * 55,
        duration: 620 + Math.random() * 200,
        size: 3.2 + Math.random() * 3.6,
        color: AI_PALETTE[i % AI_PALETTE.length],
        alpha: 0.88 + Math.random() * 0.12,
      });
    }

    const sparks: BurstSpark[] = Array.from({ length: 20 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 20 + (Math.random() - 0.5) * 0.15,
      dist: 68 + Math.random() * 64,
      size: 2.8 + Math.random() * 2.4,
      color: AI_PALETTE[i % AI_PALETTE.length],
    }));

    const TOTAL_MS = 1480;
    const MATERIALIZE_MS = 820;
    let materialized = false;
    let rafId = 0;
    const startTime = performance.now();

    const frame = (now: number) => {
      const elapsed = now - startTime;
      const globalT = Math.min(1, elapsed / TOTAL_MS);

      ctx.clearRect(0, 0, w, h);

      // 1. Soft atmospheric scrim so vibrant particles pop sharply on BOTH light & dark themes
      const veilAlpha =
        globalT < 0.78 ? Math.min(0.42, globalT * 0.95) : Math.max(0, (1 - globalT) * 1.9);
      if (veilAlpha > 0.005) {
        ctx.fillStyle = `rgba(16, 14, 24, ${veilAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.save();
      // Use standard `source-over` with luminous halo passes so particles stay vivid over warm light paper
      ctx.globalCompositeOperation = 'source-over';

      // 2. Spiraling particle streams detaching from all 4 window edges toward (cx, cy)
      let arrivedEnergy = 0;
      for (const p of particles) {
        const localMs = elapsed - p.delay;
        if (localMs < 0) continue;
        const u = Math.min(1, localMs / p.duration);
        if (u >= 1) {
          arrivedEnergy += 1;
          continue;
        }
        const ease = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        const inv = 1 - ease;
        const x = inv * inv * p.startX + 2 * inv * ease * p.ctrlX + ease * ease * cx;
        const y = inv * inv * p.startY + 2 * inv * ease * p.ctrlY + ease * ease * cy;

        const prevEase = Math.max(0, ease - 0.14);
        const pinv = 1 - prevEase;
        const px = pinv * pinv * p.startX + 2 * pinv * prevEase * p.ctrlX + prevEase * prevEase * cx;
        const py = pinv * pinv * p.startY + 2 * pinv * prevEase * p.ctrlY + prevEase * prevEase * cy;

        const fade = u > 0.88 ? (1 - u) / 0.12 : Math.min(1, u / 0.1);

        // Soft outer luminous trail
        const grad = ctx.createLinearGradient(px, py, x, y);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(1, p.color);
        ctx.strokeStyle = grad;
        ctx.globalAlpha = p.alpha * fade * 0.92;
        ctx.lineWidth = p.size * (0.8 + ease * 0.55);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();

        // Colored outer aura dot
        ctx.fillStyle = p.color;
        ctx.globalAlpha = p.alpha * fade * 0.5;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // Crisp bright white-hot core
        ctx.fillStyle = '#FFFFFF';
        ctx.globalAlpha = p.alpha * fade;
        ctx.beginPath();
        ctx.arc(x, y, p.size * 0.62, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Central luminous singularity building up as particles converge
      const energyRatio = Math.min(1, arrivedEnergy / (particleCount * 0.62));
      if (energyRatio > 0.02 && elapsed < 1300) {
        const coreFade =
          elapsed > MATERIALIZE_MS ? Math.max(0, 1 - (elapsed - MATERIALIZE_MS) / 460) : 1;
        const radius =
          32 + energyRatio * 84 + (elapsed > MATERIALIZE_MS ? (elapsed - MATERIALIZE_MS) * 0.09 : 0);
        const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
        core.addColorStop(0, `rgba(255, 255, 255, ${(0.96 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(0.32, `rgba(130, 84, 255, ${(0.76 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(0.65, `rgba(255, 59, 107, ${(0.42 * energyRatio * coreFade).toFixed(3)})`);
        core.addColorStop(1, 'rgba(47, 136, 255, 0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Crystallization shockwave + outward micro-sparks as file emblem materializes
      if (elapsed >= MATERIALIZE_MS) {
        if (!materialized) {
          materialized = true;
          setMaterializeVisible(true);
        }
        const bT = Math.min(1, (elapsed - MATERIALIZE_MS) / 560);
        const bEase = 1 - Math.pow(1 - bT, 3);
        const ringAlpha = Math.max(0, (1 - bT) * 0.85);

        ctx.strokeStyle = `rgba(176, 132, 255, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 3.2 * (1 - bT * 0.55);
        ctx.beginPath();
        ctx.arc(cx, cy, 26 + bEase * 114, 0, Math.PI * 2);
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

  const clamped = Math.max(3, Math.min(100, Math.round(progress)));
  const pathD = buildPerimeterPath(viewport.w, viewport.h, 4, 14);
  const [headX, headY] = sampleClockwiseFromTopCenter(clamped / 100, viewport.w, viewport.h, 4);
  const primaryName = fileNames[0] ?? '会议文件';
  const extraCount = fileNames.length > 1 ? ` 等 ${fileNames.length} 份` : '';

  return (
    <div
      className={`ai-transfer-overlay ${stage === 'converging' ? 'stage-converging' : 'stage-receiving'}`}
      aria-live="polite"
    >
      {/* Layer 1: Subtle Apple Intelligence Ambient Rim (gentle halo so the vivid progress arc stands out) */}
      <div className="ai-edge-aura" aria-hidden="true" />

      {/* Layer 2: Exact Perimeter Progress Marquee SVG (traces 0% -> 100% clockwise from top center) */}
      <svg
        className="ai-perimeter-svg"
        width={viewport.w}
        height={viewport.h}
        viewBox={`0 0 ${viewport.w} ${viewport.h}`}
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`aiGrad-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FF3B6B" />
            <stop offset="24%" stopColor="#FF8840" />
            <stop offset="48%" stopColor="#0FC8A8" />
            <stop offset="72%" stopColor="#2F88FF" />
            <stop offset="92%" stopColor="#8A5BFF" />
            <stop offset="100%" stopColor="#FF3B6B" />
          </linearGradient>
          <filter id={`aiBloom-${uid}`} x="-12%" y="-12%" width="124%" height="124%">
            <feGaussianBlur stdDeviation="5.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Subtle unlit perimeter guide rail */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="2.5"
          strokeOpacity="0.18"
          strokeLinecap="round"
        />

        {/* Wide iridescent bloom along the completed progress edge */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="12"
          strokeOpacity="0.58"
          strokeLinecap="round"
          strokeDasharray="100 100"
          strokeDashoffset={100 - clamped}
          filter={`url(#aiBloom-${uid})`}
          className="ai-progress-stroke"
        />

        {/* Crisp vivid rainbow progress ribbon */}
        <path
          d={pathD}
          pathLength={100}
          stroke={`url(#aiGrad-${uid})`}
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeDasharray="100 100"
          strokeDashoffset={100 - clamped}
          className="ai-progress-stroke"
        />

        {/* Kinetic marquee shimmer sweeping continuously along perimeter */}
        {stage === 'receiving' && (
          <path
            d={pathD}
            pathLength={100}
            stroke="#FFFFFF"
            strokeOpacity="0.82"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="10 90"
            className="ai-marquee-runner"
          />
        )}

        {/* Luminous leading comet orb at the exact current progress tip */}
        {stage === 'receiving' && (
          <g className="ai-progress-head">
            <circle cx={headX} cy={headY} r="10" fill="#8A5BFF" fillOpacity="0.45" filter={`url(#aiBloom-${uid})`} />
            <circle cx={headX} cy={headY} r="4.5" fill="#FFFFFF" />
          </g>
        )}
      </svg>

      {/* Bottom-edge sleek floating live progress capsule during Stage 1 (never covers header) */}
      {stage === 'receiving' && (
        <div className="ai-progress-pill" role="status">
          <span className="ai-spectrum-dot" aria-hidden="true" />
          <div className="ai-progress-pill-text">
            <span className="ai-progress-pill-title">
              {protocol === 'air-drop' ? 'AirDrop 投送中' : '互传接收中'} · {senderName}
            </span>
            <span className="ai-progress-pill-sub">
              {primaryName}
              {extraCount}
            </span>
          </div>
          <span className="ai-progress-pill-pct">{clamped}%</span>
        </div>
      )}

      {/* Stage 2 Canvas: Spiral luminous particles converging from all 4 edges to center */}
      {stage === 'converging' && <canvas ref={canvasRef} className="ai-particle-canvas" aria-hidden="true" />}

      {/* Stage 2c: Materialized File Emblem emerging from converged particles */}
      {stage === 'converging' && materializeVisible && (
        <div className="ai-materialized-file" role="status">
          <div className={`ai-materialized-badge ${fileCategory}`}>
            <span>{categoryShortLabel(fileCategory)}</span>
          </div>
          <div className="ai-materialized-name">
            {primaryName}
            {extraCount}
          </div>
          <div className="ai-materialized-sub">粒子汇聚完成 · 正在就绪</div>
        </div>
      )}
    </div>
  );
};
