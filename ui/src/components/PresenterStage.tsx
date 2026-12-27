// SPDX-License-Identifier: GPL-2.0-only
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  CloseIcon,
  ExternalIcon,
  PenIcon,
  SendIcon,
  TimerIcon,
} from './MeepMark';
import { BoardFile, formatBytes, protocolBadgeLabel } from '../lib/types';

interface Stroke {
  color: string;
  width: number;
  points: { x: number; y: number }[];
}

interface PresenterStageProps {
  file: BoardFile;
  files: BoardFile[];
  boardName: string;
  onSelectFile: (file: BoardFile) => void;
  onOpenNative: (file: BoardFile) => void;
  onSaveSnapshot: (snapshot: BoardFile) => void;
  onOpenRelay: (file: BoardFile) => void;
  onClose: () => void;
}

const INK_COLORS = [
  { id: 'terracotta', label: '陶土红', hex: '#D95338' },
  { id: 'cobalt', label: '标注蓝', hex: '#1A66E5' },
  { id: 'alpine', label: '松林绿', hex: '#2F7D4E' },
];

const TIMER_PRESETS = [5, 15, 30];
const MAX_CANVAS_DPR = 1.5; // Caps 4K HiDPI GPU fill-rate while remaining razor sharp
const MIN_POINT_DIST_SQ = 4; // >= 2px movement threshold to avoid bloated 240Hz IR touch point arrays

function formatTimer(secs: number): string {
  const safe = Math.max(0, secs);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const PresenterStage: React.FC<PresenterStageProps> = ({
  file,
  files,
  boardName,
  onSelectFile,
  onOpenNative,
  onSaveSnapshot,
  onOpenRelay,
  onClose,
}) => {
  const [annotateOn, setAnnotateOn] = useState(false);
  const [inkColor, setInkColor] = useState(INK_COLORS[0].hex);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const [timerPresetMins, setTimerPresetMins] = useState(15);
  const [secondsLeft, setSecondsLeft] = useState(15 * 60);
  const [timerRunning, setTimerRunning] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const drawingRef = useRef(false);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const cachedRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const lastPxRef = useRef<{ x: number; y: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const currentIdx = files.findIndex((f) => f.id === file.id);
  const hasPrev = currentIdx > 0;
  const hasNext = currentIdx >= 0 && currentIdx < files.length - 1;

  // Clear ink strokes & pending toast timers when switching file or unmounting
  useEffect(() => {
    setStrokes([]);
    setSavedBanner(null);
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [file.id]);

  // Countdown tick
  useEffect(() => {
    if (!timerRunning) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [timerRunning]);

  // Support wireless presenter clicker remotes (PageDown/Right -> Next, PageUp/Left -> Prev, Esc -> Exit)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if ((e.key === 'ArrowRight' || e.key === 'PageDown') && hasNext) {
        onSelectFile(files[currentIdx + 1]);
      } else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && hasPrev) {
        onSelectFile(files[currentIdx - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIdx, files, hasNext, hasPrev, onClose, onSelectFile]);

  // Full redraw is invoked ONLY on mount, resize, undo, clear, or slide change — never during pointermove.
  const redrawCanvas = useCallback((allStrokes: Stroke[]) => {
    const canvas = canvasRef.current;
    const box = stageBoxRef.current;
    if (!canvas || !box) return;
    const rect = box.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of allStrokes) {
      if (s.points.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.beginPath();
      ctx.moveTo(s.points[0].x * rect.width, s.points[0].y * rect.height);
      for (let i = 1; i < s.points.length; i += 1) {
        ctx.lineTo(s.points[i].x * rect.width, s.points[i].y * rect.height);
      }
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    redrawCanvas(strokes);
    let rafId: number | null = null;
    const onResize = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        redrawCanvas(strokes);
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [strokes, file.id, redrawCanvas]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!annotateOn) return;
    const canvas = e.currentTarget;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    cachedRectRef.current = {
      left: rect.left,
      top: rect.top,
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
    };
    const px = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
    const py = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
    lastPxRef.current = { x: px, y: py };

    const norm = { x: px / cachedRectRef.current.width, y: py / cachedRectRef.current.height };
    drawingRef.current = true;
    activeStrokeRef.current = { color: inkColor, width: 4.5, points: [norm] };

    // Paint initial dot directly in O(1)
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_DPR);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + 0.1, py + 0.1);
      ctx.stroke();
    }
  };

  // O(1) incremental segment draw: zero full-canvas clears, zero getBoundingClientRect() reflows.
  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!annotateOn || !drawingRef.current || !activeStrokeRef.current || !cachedRectRef.current || !lastPxRef.current) {
      return;
    }
    const rect = cachedRectRef.current;
    const px = Math.min(rect.width, Math.max(0, e.clientX - rect.left));
    const py = Math.min(rect.height, Math.max(0, e.clientY - rect.top));
    const dx = px - lastPxRef.current.x;
    const dy = py - lastPxRef.current.y;
    if (dx * dx + dy * dy < MIN_POINT_DIST_SQ) return;

    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.beginPath();
      ctx.moveTo(lastPxRef.current.x, lastPxRef.current.y);
      ctx.lineTo(px, py);
      ctx.stroke();
    }

    lastPxRef.current = { x: px, y: py };
    activeStrokeRef.current.points.push({ x: px / rect.width, y: py / rect.height });
  };

  const handlePointerUp = () => {
    if (!drawingRef.current || !activeStrokeRef.current) return;
    drawingRef.current = false;
    cachedRectRef.current = null;
    lastPxRef.current = null;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (finished.points.length === 1) {
      finished.points.push({ ...finished.points[0] });
    }
    setStrokes((prev) => [...prev, finished]);
  };

  const handleSelectTimerPreset = (mins: number) => {
    setTimerPresetMins(mins);
    setSecondsLeft(mins * 60);
    setTimerRunning(false);
  };

  const handleSaveSnapshot = () => {
    const outW = 1280;
    const outH = 720;
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    const finalize = () => {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const s of strokes) {
        if (s.points.length < 2) continue;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * 1.4;
        ctx.beginPath();
        ctx.moveTo(s.points[0].x * outW, s.points[0].y * outH);
        for (let i = 1; i < s.points.length; i += 1) {
          ctx.lineTo(s.points[i].x * outW, s.points[i].y * outH);
        }
        ctx.stroke();
      }

      const dataUrl = off.toDataURL('image/png');
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const baseName = file.name.replace(/\.[^.]+$/, '');
      const snapName = `批注快照_${baseName}_${hhmm}.png`;
      const approxBytes = Math.round((dataUrl.length * 3) / 4);

      onSaveSnapshot({
        id: `snap-${Date.now()}`,
        name: snapName,
        localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${snapName}`,
        sizeBytes: approxBytes,
        category: 'image',
        senderName: `${boardName} · 批注快照`,
        protocol: 'local-board',
        receivedAtMs: Date.now(),
        previewUrl: dataUrl,
      });

      setSavedBanner(`已保存「${snapName}」至会议文件栏，散会可直接离线发回手机`);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setSavedBanner(null);
        toastTimerRef.current = null;
      }, 4500);
    };

    ctx.fillStyle = '#FAF9F5';
    ctx.fillRect(0, 0, outW, outH);

    if (file.previewUrl) {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min((outW - 80) / img.width, (outH - 80) / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (outW - w) / 2, (outH - h) / 2, w, h);
        finalize();
      };
      img.onerror = finalize;
      img.src = file.previewUrl;
      return;
    }

    ctx.strokeStyle = '#E3DDD1';
    ctx.lineWidth = 2;
    ctx.strokeRect(40, 40, outW - 80, outH - 80);

    ctx.fillStyle = '#C96442';
    ctx.font = '600 22px "Noto Sans SC Variable", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(`MeepSend · ${boardName}`, 84, 108);

    ctx.fillStyle = '#1C1B18';
    ctx.font = '700 44px "Noto Sans SC Variable", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(file.name.slice(0, 34), 84, 186);

    ctx.fillStyle = '#5C584F';
    ctx.font = '500 22px "Noto Sans SC Variable", "Microsoft YaHei UI", sans-serif';
    ctx.fillText(
      `来源：${file.senderName}  ·  ${protocolBadgeLabel(file.protocol)}  ·  ${formatBytes(file.sizeBytes)}`,
      84,
      236,
    );

    if (file.textContent) {
      const lines = file.textContent.split('\n').slice(0, 12);
      ctx.fillStyle = '#1C1B18';
      ctx.font = '500 24px "Noto Sans SC Variable", "Microsoft YaHei UI", sans-serif';
      lines.forEach((line, i) => {
        ctx.fillText(line.slice(0, 56), 84, 304 + i * 34);
      });
    } else {
      ctx.fillStyle = '#5C584F';
      ctx.font = '500 24px "Noto Sans SC Variable", "Microsoft YaHei UI", sans-serif';
      ctx.fillText('会议室全屏批注画布快照（可直接通过 AirDrop / 小米互传离线带走）', 84, 330);
    }

    finalize();
  };

  const timerLow = secondsLeft > 0 && secondsLeft <= 60;

  return (
    <div className="stage-overlay" role="dialog" aria-modal="true" aria-label={`全屏演示：${file.name}`}>
      <header className="stage-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <span className="ui-chip ui-chip-primary">
            {currentIdx >= 0 ? `${currentIdx + 1} / ${files.length}` : '演示中'}
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="stage-filename">{file.name}</div>
            <div className="stage-meta">
              {file.senderName} · {protocolBadgeLabel(file.protocol)} · {formatBytes(file.sizeBytes)}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="stage-timer-pill">
            <button
              className={`stage-timer-main ${timerLow ? 'warn' : ''}`}
              onClick={() => setTimerRunning((r) => !r)}
              title="点击开始或暂停演讲倒计时"
            >
              <TimerIcon size={16} />
              <span>{formatTimer(secondsLeft)}</span>
              <span style={{ fontSize: 12, opacity: 0.72 }}>{timerRunning ? '暂停' : '计时'}</span>
            </button>
            <div className="stage-timer-presets">
              {TIMER_PRESETS.map((m) => (
                <button
                  key={m}
                  className={`stage-preset-btn ${timerPresetMins === m ? 'active' : ''}`}
                  onClick={() => handleSelectTimerPreset(m)}
                >
                  {m}分
                </button>
              ))}
            </div>
          </div>

          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={() => onOpenNative(file)}>
            <ExternalIcon />
            系统软件打开
          </button>

          <button className="ui-btn ui-btn-filled ui-btn-compact" onClick={onClose}>
            <CloseIcon />
            退出演示
          </button>
        </div>
      </header>

      <div className="stage-body">
        <div className="stage-canvas-box" ref={stageBoxRef}>
          {file.previewUrl ? (
            <img src={file.previewUrl} alt={file.name} className="stage-image" draggable={false} decoding="async" />
          ) : file.textContent ? (
            <div className="stage-note-sheet">
              <div className="stage-note-kicker">会议室离线纪要 · {boardName}</div>
              <h2 className="stage-note-title">{file.name.replace(/\.md$/i, '')}</h2>
              <pre className="stage-note-body">{file.textContent}</pre>
            </div>
          ) : (
            <div className="stage-slide-mock">
              <span className="ui-chip ui-chip-primary">
                {file.category === 'presentation' ? '演示文稿预览舞台' : '文档大屏预览舞台'}
              </span>
              <h1 className="stage-slide-title">{file.name}</h1>
              <p className="stage-slide-sub">
                由 <strong>{file.senderName}</strong> 通过{' '}
                <strong>{protocolBadgeLabel(file.protocol)}</strong> 离线直传 · 大小 {formatBytes(file.sizeBytes)}
              </p>
              <div className="stage-slide-hint">
                点击下方 <strong>「开启批注画笔」</strong> 可直接用手在大屏上圈画重点，点击{' '}
                <strong>「保存批注快照」</strong> 可瞬间生成图片存入会议文件栏；Windows 实机也可点右上角「系统软件打开」直接调用 PowerPoint / WPS。
              </div>
            </div>
          )}

          <canvas
            ref={canvasRef}
            className={`stage-ink-canvas ${annotateOn ? 'active' : ''}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        </div>

        {savedBanner && <div className="stage-toast">{savedBanner}</div>}
      </div>

      <footer className="stage-dock">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            className="ui-btn ui-btn-surface ui-btn-compact"
            disabled={!hasPrev}
            onClick={() => hasPrev && onSelectFile(files[currentIdx - 1])}
          >
            <ArrowLeftIcon size={17} />
            上一份
          </button>
          <button
            className="ui-btn ui-btn-surface ui-btn-compact"
            disabled={!hasNext}
            onClick={() => hasNext && onSelectFile(files[currentIdx + 1])}
          >
            下一份
            <ArrowRightIcon size={17} />
          </button>
        </div>

        <div className="stage-ink-tools">
          <button
            className={`ui-btn ui-btn-compact ${annotateOn ? 'ui-btn-filled' : 'ui-btn-tonal'}`}
            onClick={() => setAnnotateOn((v) => !v)}
          >
            <PenIcon size={17} />
            {annotateOn ? '批注画笔已开启' : '开启批注画笔'}
          </button>

          <div className="ink-swatch-group" aria-label="批注墨水颜色">
            {INK_COLORS.map((c) => (
              <button
                key={c.id}
                className={`ink-swatch ${inkColor === c.hex ? 'active' : ''}`}
                style={{ backgroundColor: c.hex }}
                title={c.label}
                onClick={() => {
                  setInkColor(c.hex);
                  setAnnotateOn(true);
                }}
              />
            ))}
          </div>

          <button
            className="ui-btn ui-btn-surface ui-btn-compact"
            disabled={strokes.length === 0}
            onClick={() => setStrokes((prev) => prev.slice(0, -1))}
          >
            撤销
          </button>
          <button
            className="ui-btn ui-btn-surface ui-btn-compact"
            disabled={strokes.length === 0}
            onClick={() => setStrokes([])}
          >
            清空
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="ui-btn ui-btn-tonal ui-btn-compact" onClick={handleSaveSnapshot}>
            <CameraIcon size={17} />
            保存批注快照
          </button>
          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={() => onOpenRelay(file)}>
            <SendIcon size={16} />
            发回手机
          </button>
        </div>
      </footer>
    </div>
  );
};
