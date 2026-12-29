// SPDX-License-Identifier: GPL-2.0-only
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckIcon,
  CloseIcon,
  CollapseIcon,
  CopyIcon,
  ExternalOpenIcon,
  FlaskIcon,
  FolderIcon,
  GuideIcon,
  MeepBadge,
  MoonIcon,
  NoteIcon,
  PinIcon,
  PlayIcon,
  RadioIcon,
  SendIcon,
  SettingsIcon,
  ShieldIcon,
  SunIcon,
  TrashIcon,
  UploadIcon,
  VolumeIcon,
} from './components/MeepMark';
import { SlidingNumber } from './components/MotionPrimitives';
import { RadarStage } from './components/RadarStage';
import { GlowStage, TransferGlowOverlay } from './components/TransferGlowOverlay';
import { ReceivedActionDialog } from './components/ReceivedActionDialog';
import type {
  ClaudeAccent,
  ColorMode,
  DesignStyle,
  GoogleAccent,
  LiquidAccent,
  RuntimeDiagnostics,
} from './components/SettingsView';
import { invokeDesktop, isTauriRuntime } from './lib/bridge';
import {
  BoardFile,
  CoordinatorLog,
  DiscoveredPeer,
  FileCategory,
  NicPhase,
  RSSI_THRESHOLDS,
  RssiPreset,
  TransferProtocol,
  TransferRequest,
  categoryOf,
  formatBytes,
  protocolBadgeLabel,
} from './lib/types';

const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
);
const PresenterStage = lazy(() =>
  import('./components/PresenterStage').then((m) => ({ default: m.PresenterStage })),
);
const CrossRelayDialog = lazy(() =>
  import('./components/CrossRelayDialog').then((m) => ({ default: m.CrossRelayDialog })),
);
const QuickNoteDialog = lazy(() =>
  import('./components/QuickNoteDialog').then((m) => ({ default: m.QuickNoteDialog })),
);
const GuestGuideDialog = lazy(() =>
  import('./components/GuestGuideDialog').then((m) => ({ default: m.GuestGuideDialog })),
);
const AudioTestDialog = lazy(() =>
  import('./components/AudioTestDialog').then((m) => ({ default: m.AudioTestDialog })),
);

const STORAGE_KEY = 'meepsend_board_prefs_v3';

type CategoryFilter = 'all' | 'presentation' | 'doc-note' | 'image';

interface ReceiveToastState {
  id: string;
  title: string;
  detail: string;
  targetFileId?: string;
}

type PolledEngineEvent =
  | { kind: 'asked'; request: TransferRequest }
  | { kind: 'autoAccepted'; request: TransferRequest }
  | { kind: 'progress'; transferId: string; done: number; total: number | null }
  | { kind: 'stored'; transferId: string; files: BoardFile[] }
  | { kind: 'lost'; transferId: string; reason: string }
  | { kind: 'peerFound'; peer: DiscoveredPeer }
  | { kind: 'peerGone'; id: string }
  | {
      kind: 'sendState';
      transferId: string;
      state: string;
      done: number;
      total: number | null;
      reason: string | null;
    }
  | { kind: 'log'; level: 'info' | 'warn' | 'success'; message: string };

interface GlowMeta {
  senderName: string;
  fileNames: string[];
  fileCategory: FileCategory;
  protocol: TransferProtocol;
}

interface SavedPrefs {
  designStyle: DesignStyle;
  liquidAccent: LiquidAccent;
  claudeAccent: ClaudeAccent;
  googleAccent: GoogleAccent;
  colorMode: ColorMode;
  boardName: string;
  autoAccept: boolean;
  rssiPreset: RssiPreset;
  autoPurgeMins: number;
  idleKeepaliveSecs: number;
  receiveAnimEnabled: boolean;
  autoPresentOnApprove: boolean;
  launchMinimizedOnBoot: boolean;
}

interface PickedLocalFile {
  path: string;
  name: string;
  sizeBytes: number;
}

function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '';
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bytesPerSec >= 1024) return `${Math.round(bytesPerSec / 1024)} KB/s`;
  return `${Math.round(bytesPerSec)} B/s`;
}

function loadPrefs(): Partial<SavedPrefs> {
  try {
    const rawV3 = window.localStorage.getItem(STORAGE_KEY);
    if (rawV3) return JSON.parse(rawV3) as Partial<SavedPrefs>;
    // Smoothly migrate saved board name & meeting guardrails from v2/v1 while adopting Liquid Glass pure-white default
    const legacy =
      window.localStorage.getItem('meepsend_board_prefs_v2') ??
      window.localStorage.getItem('meepsend_board_prefs_v1');
    if (legacy) {
      const prev = JSON.parse(legacy) as Partial<SavedPrefs>;
      return {
        boardName: prev.boardName,
        rssiPreset: prev.rssiPreset,
        autoPurgeMins: prev.autoPurgeMins,
        idleKeepaliveSecs: prev.idleKeepaliveSecs,
        receiveAnimEnabled: prev.receiveAnimEnabled,
        autoPresentOnApprove: prev.autoPresentOnApprove,
        launchMinimizedOnBoot: prev.launchMinimizedOnBoot,
      };
    }
    return {};
  } catch {
    return {};
  }
}

function revokeBlobUrl(url?: string) {
  if (url && url.startsWith('blob:')) {
    URL.revokeObjectURL(url);
  }
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

const PHASE_COPY: Record<NicPhase, { title: string; short: string; busy: boolean }> = {
  'idle-windows-owned': {
    title: '单网卡待命 · 苹果/小米随时可传',
    short: '已就绪',
    busy: false,
  },
  'acquiring-air-drop': {
    title: '正在唤醒 Apple AirDrop 通道...',
    short: '切卡中',
    busy: true,
  },
  'active-air-drop': {
    title: 'Apple AirDrop 离线直传中',
    short: '接收中',
    busy: true,
  },
  'active-mta-v1': {
    title: '小米互传 (MTA v1) 离线直传中',
    short: '互传中',
    busy: true,
  },
  'releasing-to-windows': {
    title: '传输完成 · 正在归还无线网卡',
    short: '归还中',
    busy: true,
  },
};

export default function App() {
  const initial = useMemo(() => loadPrefs(), []);

  const [activeView, setActiveView] = useState<'home' | 'settings'>('home');
  const [designStyle, setDesignStyle] = useState<DesignStyle>(initial.designStyle ?? 'liquid-glass');
  const [liquidAccent, setLiquidAccent] = useState<LiquidAccent>(initial.liquidAccent ?? 'crystal-blue');
  const [claudeAccent, setClaudeAccent] = useState<ClaudeAccent>(initial.claudeAccent ?? 'cosmic');
  const [googleAccent, setGoogleAccent] = useState<GoogleAccent>(initial.googleAccent ?? 'google-blue');
  const [colorMode, setColorMode] = useState<ColorMode>(initial.colorMode ?? 'light');

  const [boardName, setBoardName] = useState(initial.boardName ?? '3楼 · 创新大会议室');
  const [collapsedDock, setCollapsedDock] = useState(initial.launchMinimizedOnBoot ?? false);
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const [showSimulator, setShowSimulator] = useState(false);
  const [showGuestGuide, setShowGuestGuide] = useState(false);
  const [showQuickNote, setShowQuickNote] = useState(false);
  const [showAudioTest, setShowAudioTest] = useState(false);
  const [relayTargetFile, setRelayTargetFile] = useState<BoardFile | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [dragHovering, setDragHovering] = useState(false);
  const [receiveToast, setReceiveToast] = useState<ReceiveToastState | null>(null);
  const [freshFileIds, setFreshFileIds] = useState<string[]>([]);

  const [doNotDisturb, setDoNotDisturb] = useState(false);
  const [autoAccept, setAutoAccept] = useState(initial.autoAccept ?? false);
  const [receiveAnimEnabled, setReceiveAnimEnabled] = useState(initial.receiveAnimEnabled ?? true);
  const [autoPresentOnApprove, setAutoPresentOnApprove] = useState(initial.autoPresentOnApprove ?? false);
  const [launchMinimizedOnBoot, setLaunchMinimizedOnBoot] = useState(initial.launchMinimizedOnBoot ?? false);
  const [rssiPreset, setRssiPreset] = useState<RssiPreset>(initial.rssiPreset ?? 'standard-room');
  const [blockedCount, setBlockedCount] = useState(0);
  const [autoPurgeMins, setAutoPurgeMins] = useState(initial.autoPurgeMins ?? 60);
  const [idleKeepaliveSecs, setIdleKeepaliveSecs] = useState(initial.idleKeepaliveSecs ?? 15);

  const [nicPhase, setNicPhase] = useState<NicPhase>('idle-windows-owned');
  const [activeTransfer, setActiveTransfer] = useState<TransferRequest | null>(null);
  const [transferProgress, setTransferProgress] = useState(0);
  const [transferSpeedLabel, setTransferSpeedLabel] = useState('');
  const [pendingQueue, setPendingQueue] = useState<TransferRequest[]>([]);
  const [awaitingApproval, setAwaitingApproval] = useState<TransferRequest[]>([]);
  const [files, setFiles] = useState<BoardFile[]>([]);
  const [presentingFileId, setPresentingFileId] = useState<string | null>(null);
  const [runtimeDiag, setRuntimeDiag] = useState<RuntimeDiagnostics | null>(null);
  const [lookingPeers, setLookingPeers] = useState(false);
  const [discoveredPeers, setDiscoveredPeers] = useState<DiscoveredPeer[]>([]);

  const [glowStage, setGlowStage] = useState<GlowStage>('idle');
  const [glowMeta, setGlowMeta] = useState<GlowMeta>({
    senderName: '',
    fileNames: [],
    fileCategory: 'other',
    protocol: 'air-drop',
  });
  const [receivedActionFiles, setReceivedActionFiles] = useState<BoardFile[]>([]);
  const [logs, setLogs] = useState<CoordinatorLog[]>([
    {
      id: 'init-1',
      time: nowTimeLabel(),
      level: 'success',
      text: 'MeepSend Liquid Glass 极简引擎已就绪：单网卡按需模式待命中。',
    },
  ]);

  const queueRef = useRef<TransferRequest[]>([]);
  const phaseRef = useRef<NicPhase>('idle-windows-owned');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusMenuRef = useRef<HTMLDivElement | null>(null);
  const dragCounterRef = useRef(0);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<Set<number>>(new Set());
  const lastActivityRef = useRef<number>(Date.now());
  const toastTimerRef = useRef<number | null>(null);
  const freshTimerRef = useRef<number | null>(null);
  const startExecutionRef = useRef<(req: TransferRequest, autoPresent: boolean) => void>(() => {});
  const pendingModalFilesRef = useRef<BoardFile[]>([]);
  const activeRealTransferRef = useRef<TransferRequest | null>(null);
  const receiveOfferRef = useRef<(req: TransferRequest) => void>(() => {});
  const speedTrackerRef = useRef<{ bytes: number; timeMs: number }>({ bytes: 0, timeMs: 0 });

  const activeAccent =
    designStyle === 'liquid-glass' ? liquidAccent : designStyle === 'claude' ? claudeAccent : googleAccent;
  const isEditorial = designStyle === 'claude';

  // Clean up any leaked timers and blob object URLs on unmount
  useEffect(() => {
    const timers = timersRef.current;
    const blobs = blobUrlsRef.current;
    return () => {
      timers.forEach((id) => {
        window.clearInterval(id);
        window.clearTimeout(id);
      });
      timers.clear();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
      blobs.forEach((url) => revokeBlobUrl(url));
      blobs.clear();
    };
  }, []);

  // Close top status popover when tapping outside
  useEffect(() => {
    if (!showStatusMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (statusMenuRef.current && !statusMenuRef.current.contains(e.target as Node)) {
        setShowStatusMenu(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [showStatusMenu]);

  // Debounced preference persistence
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const payload: SavedPrefs = {
          designStyle,
          liquidAccent,
          claudeAccent,
          googleAccent,
          colorMode,
          boardName,
          autoAccept,
          rssiPreset,
          autoPurgeMins,
          idleKeepaliveSecs,
          receiveAnimEnabled,
          autoPresentOnApprove,
          launchMinimizedOnBoot,
        };
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors in restricted webviews.
      }
    }, 280);
    return () => window.clearTimeout(id);
  }, [
    designStyle,
    liquidAccent,
    claudeAccent,
    googleAccent,
    colorMode,
    boardName,
    autoAccept,
    rssiPreset,
    autoPurgeMins,
    idleKeepaliveSecs,
    receiveAnimEnabled,
    autoPresentOnApprove,
    launchMinimizedOnBoot,
  ]);

  const pushLog = useCallback((level: CoordinatorLog['level'], text: string) => {
    setLogs((prev) => [
      { id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, time: nowTimeLabel(), level, text },
      ...prev.slice(0, 39),
    ]);
  }, []);

  // Auto-purge session files when the board sits completely idle for `autoPurgeMins`
  useEffect(() => {
    if (files.length === 0) return;
    lastActivityRef.current = Date.now();
    let lastBump = lastActivityRef.current;

    const bumpActivity = () => {
      const now = Date.now();
      if (now - lastBump > 10_000) {
        lastBump = now;
        lastActivityRef.current = now;
      }
    };

    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });

    const intervalId = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= autoPurgeMins * 60_000) {
        setFiles((prev) => {
          prev.forEach((f) => {
            if (f.previewUrl && f.previewUrl.startsWith('blob:')) {
              revokeBlobUrl(f.previewUrl);
              blobUrlsRef.current.delete(f.previewUrl);
            }
          });
          return [];
        });
        setPresentingFileId(null);
        setRelayTargetFile(null);
        setCategoryFilter('all');
        void invokeDesktop('purge_session');
        pushLog('warn', `已连续 ${autoPurgeMins} 分钟无人操作，系统已自动清理全部会议临时文件。`);
      }
    }, 30_000);

    return () => {
      window.removeEventListener('pointerdown', bumpActivity);
      window.removeEventListener('keydown', bumpActivity);
      window.clearInterval(intervalId);
    };
  }, [files.length, autoPurgeMins, pushLog]);

  // Global Escape shortcut for overlays
  useEffect(() => {
    if (!showAudioTest && !showGuestGuide && !showQuickNote && !relayTargetFile && !showStatusMenu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showStatusMenu) setShowStatusMenu(false);
      else if (showAudioTest) setShowAudioTest(false);
      else if (showGuestGuide) setShowGuestGuide(false);
      else if (showQuickNote) setShowQuickNote(false);
      else if (relayTargetFile) setRelayTargetFile(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAudioTest, showGuestGuide, showQuickNote, relayTargetFile, showStatusMenu]);

  const triggerReceiveFeedback = useCallback(
    (title: string, detail: string, newIds: string[] = [], targetFileId?: string) => {
      lastActivityRef.current = Date.now();
      setReceiveToast({
        id: `toast-${Date.now()}`,
        title,
        detail,
        targetFileId,
      });
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => {
        setReceiveToast(null);
        toastTimerRef.current = null;
      }, 3400);

      if (newIds.length > 0) {
        setFreshFileIds(newIds);
        if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
        freshTimerRef.current = window.setTimeout(() => {
          setFreshFileIds([]);
          freshTimerRef.current = null;
        }, 2400);
      }
    },
    [],
  );

  // Sync persisted meeting-board settings down to Rust host and auto-launch engines on startup
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;

    const bootstrapDesktop = async () => {
      if (initial.boardName) await invokeDesktop('set_board_name', { name: initial.boardName });
      if (initial.autoAccept !== undefined) await invokeDesktop('set_auto_accept', { enabled: initial.autoAccept });
      if (initial.rssiPreset) await invokeDesktop('set_rssi_preset', { preset: initial.rssiPreset });
      if (initial.idleKeepaliveSecs) {
        await invokeDesktop('set_idle_seconds', { seconds: initial.idleKeepaliveSecs });
      }

      const diag = await invokeDesktop<RuntimeDiagnostics>('get_runtime_diagnostics');
      if (!diag || cancelled) return;
      setRuntimeDiag(diag);

      if (diag.engineDetected) {
        pushLog('success', `已检测到 Windows 底层引擎：${diag.enginePath ?? 'nekodrop-engine.exe'}`);
        const launchMsg = await invokeDesktop<string>('start_live_engines');
        if (cancelled) return;
        if (launchMsg) {
          pushLog('info', launchMsg);
          const refreshed = await invokeDesktop<RuntimeDiagnostics>('get_runtime_diagnostics');
          if (refreshed && !cancelled) setRuntimeDiag(refreshed);
        }
      } else {
        pushLog('warn', '未检测到 nekodrop-engine.exe：请先安装 nekodrop 3.7.2。');
      }
    };

    void bootstrapDesktop();
    return () => {
      cancelled = true;
    };
  }, [initial.autoAccept, initial.boardName, initial.idleKeepaliveSecs, initial.rssiPreset, pushLog]);

  const updatePhase = useCallback((next: NicPhase) => {
    phaseRef.current = next;
    setNicPhase(next);
  }, []);

  const handleConvergenceDone = useCallback(() => {
    setGlowStage('idle');
    const arrived = pendingModalFilesRef.current;
    pendingModalFilesRef.current = [];
    if (arrived.length > 0) {
      setReceivedActionFiles(arrived);
    }
  }, []);

  const completeInboundArrival = useCallback(
    (arrivedFiles: BoardFile[], senderName: string, protocol: TransferProtocol, autoPresent: boolean) => {
      if (arrivedFiles.length === 0) return;
      const newIds = arrivedFiles.map((f) => f.id);
      setFiles((prev) => [...arrivedFiles, ...prev]);
      setFreshFileIds(newIds);
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
      freshTimerRef.current = window.setTimeout(() => {
        setFreshFileIds([]);
        freshTimerRef.current = null;
      }, 2400);
      lastActivityRef.current = Date.now();

      pushLog('success', `已安全接收来自 ${senderName} 的 ${arrivedFiles.map((f) => f.name).join(', ')}`);

      if (receiveAnimEnabled) {
        pendingModalFilesRef.current = arrivedFiles;
        setGlowMeta({
          senderName,
          fileNames: arrivedFiles.map((f) => f.name),
          fileCategory: arrivedFiles[0].category,
          protocol,
        });
        setTransferProgress(100);
        setGlowStage('converging');
      } else {
        setGlowStage('idle');
        if (autoPresent && arrivedFiles[0]) {
          setPresentingFileId(arrivedFiles[0].id);
        } else {
          setReceivedActionFiles(arrivedFiles);
        }
      }
    },
    [pushLog, receiveAnimEnabled],
  );

  // Poll live backend events from `nekodrop-engine.exe`
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let alive = true;
    let polling = false;

    const tick = async () => {
      if (!alive || polling) return;
      polling = true;
      try {
        const events = await invokeDesktop<PolledEngineEvent[]>('poll_engine_events');
        if (!alive || !events || events.length === 0) return;

        for (const ev of events) {
          if (ev.kind === 'asked') {
            receiveOfferRef.current(ev.request);
          } else if (ev.kind === 'autoAccepted') {
            activeRealTransferRef.current = ev.request;
            setActiveTransfer(ev.request);
            setTransferProgress(10);
            updatePhase('active-air-drop');
            if (receiveAnimEnabled) {
              setGlowMeta({
                senderName: ev.request.peerName,
                fileNames: ev.request.fileNames,
                fileCategory: categoryOf(ev.request.fileNames[0] ?? ''),
                protocol: ev.request.protocol,
              });
              setGlowStage('receiving');
            }
            pushLog('info', `自动接收已放行：${ev.request.peerName} · ${ev.request.fileNames.join('、')}`);
          } else if (ev.kind === 'progress') {
            const now = performance.now();
            const prevTrack = speedTrackerRef.current;
            if (prevTrack.timeMs > 0 && ev.done > prevTrack.bytes) {
              const dtSec = (now - prevTrack.timeMs) / 1000;
              if (dtSec >= 0.15) {
                setTransferSpeedLabel(formatSpeed((ev.done - prevTrack.bytes) / dtSec));
                speedTrackerRef.current = { bytes: ev.done, timeMs: now };
              }
            } else if (prevTrack.timeMs === 0) {
              speedTrackerRef.current = { bytes: ev.done, timeMs: now };
            }
            const pct =
              ev.total && ev.total > 0
                ? Math.min(99, Math.max(8, Math.round((ev.done / ev.total) * 100)))
                : null;
            setTransferProgress((prev) => (pct !== null ? pct : Math.min(95, Math.max(12, prev + 7))));
            if (receiveAnimEnabled) {
              setGlowStage((stage) => (stage === 'converging' ? stage : 'receiving'));
            }
          } else if (ev.kind === 'stored') {
            speedTrackerRef.current = { bytes: 0, timeMs: 0 };
            setTransferSpeedLabel('');
            const normalized: BoardFile[] = ev.files.map((f) => ({
              ...f,
              category: categoryOf(f.name),
            }));
            const currentReq = activeRealTransferRef.current;
            const sender = normalized[0]?.senderName ?? currentReq?.peerName ?? '附近 Apple 设备';
            const proto: TransferProtocol =
              currentReq?.protocol ?? (normalized[0]?.protocol === 'xiaomi-mta-v1' ? 'xiaomi-mta-v1' : 'air-drop');
            activeRealTransferRef.current = null;
            setActiveTransfer(null);
            updatePhase('idle-windows-owned');
            completeInboundArrival(normalized, sender, proto, false);
          } else if (ev.kind === 'lost') {
            if (activeRealTransferRef.current?.id === ev.transferId) {
              activeRealTransferRef.current = null;
              setActiveTransfer(null);
              setTransferProgress(0);
              updatePhase('idle-windows-owned');
            }
            setAwaitingApproval((prev) => prev.filter((item) => item.id !== ev.transferId));
            setGlowStage('idle');
            pushLog('warn', `传输中断或已取消：${ev.reason}`);
          } else if (ev.kind === 'peerFound') {
            setDiscoveredPeers((prev) =>
              prev.some((p) => p.id === ev.peer.id)
                ? prev.map((p) => (p.id === ev.peer.id ? ev.peer : p))
                : [...prev, ev.peer],
            );
          } else if (ev.kind === 'peerGone') {
            setDiscoveredPeers((prev) => prev.filter((p) => p.id !== ev.id));
          } else if (ev.kind === 'sendState') {
            if (ev.state === 'sent' || ev.state === 'done') {
              triggerReceiveFeedback('文件已离线发出', '对方设备已成功接收');
              pushLog('success', '已通过 AirDrop 离线发出文件');
            } else if (ev.state === 'failed' || ev.state === 'declined') {
              pushLog('warn', `发送未完成：${ev.reason ?? ev.state}`);
            }
          } else if (ev.kind === 'log') {
            pushLog(ev.level, ev.message);
          }
        }
      } finally {
        polling = false;
      }
    };

    const timerId = window.setInterval(() => {
      void tick();
    }, 300);

    return () => {
      alive = false;
      window.clearInterval(timerId);
    };
  }, [completeInboundArrival, pushLog, receiveAnimEnabled, triggerReceiveFeedback, updatePhase]);

  const runNextFromQueue = useCallback(() => {
    const next = queueRef.current.shift();
    setPendingQueue([...queueRef.current]);
    if (!next) {
      updatePhase('idle-windows-owned');
      setActiveTransfer(null);
      setTransferProgress(0);
      return;
    }
    startExecutionRef.current(next, false);
  }, [updatePhase]);

  const startExecution = useCallback(
    (req: TransferRequest, autoPresent: boolean) => {
      setActiveTransfer(req);
      setTransferProgress(10);

      if (req.direction === 'inbound' && receiveAnimEnabled) {
        setGlowMeta({
          senderName: req.peerName,
          fileNames: req.fileNames,
          fileCategory: categoryOf(req.fileNames[0] ?? ''),
          protocol: req.protocol,
        });
        setGlowStage('receiving');
      }

      // Real desktop transfer driven by `nekodrop-engine.exe`
      if (isTauriRuntime() && (req.id.startsWith('airdrop:') || req.id.startsWith('mtav1:'))) {
        activeRealTransferRef.current = req;
        updatePhase(req.protocol === 'air-drop' ? 'active-air-drop' : 'active-mta-v1');
        pushLog(
          'info',
          `已确认接收 [${req.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'}] ${req.peerName}: ${req.fileNames.join(', ')}`,
        );
        return;
      }

      const beginTransferPhase = () => {
        updatePhase(req.protocol === 'air-drop' ? 'active-air-drop' : 'active-mta-v1');
        pushLog(
          'info',
          `开始${req.direction === 'inbound' ? '接收' : '跨生态发出'} [${req.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'}] ${req.peerName}: ${req.fileNames.join(', ')}`,
        );

        let pct = 12;
        setTransferSpeedLabel(formatSpeed(req.totalBytes / 1.55));
        const timer = window.setInterval(() => {
          pct += 16;
          if (pct >= 100) {
            window.clearInterval(timer);
            timersRef.current.delete(timer);
            setTransferProgress(100);
            setTransferSpeedLabel('');

            if (req.direction === 'inbound') {
              const newFiles: BoardFile[] = req.fileNames.map((name, idx) => ({
                id: `${req.id}-${idx}`,
                name,
                localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${name}`,
                sizeBytes: Math.round(req.totalBytes / Math.max(1, req.fileNames.length)),
                category: categoryOf(name),
                senderName: req.peerName,
                protocol: req.protocol,
                receivedAtMs: Date.now(),
              }));
              completeInboundArrival(newFiles, req.peerName, req.protocol, autoPresent);
            } else {
              triggerReceiveFeedback('已离线回传至手机', `${req.peerName} · 共 ${req.fileNames.length} 份文件`);
              pushLog('success', `已离线回传至 ${req.peerName}（共 ${req.fileNames.length} 份）`);
            }

            if (req.protocol === 'air-drop') {
              const nextIsAirDrop = queueRef.current[0]?.protocol === 'air-drop';
              if (nextIsAirDrop) {
                runNextFromQueue();
              } else {
                updatePhase('releasing-to-windows');
                const relTimer = window.setTimeout(() => {
                  timersRef.current.delete(relTimer);
                  runNextFromQueue();
                }, 650);
                timersRef.current.add(relTimer);
              }
            } else {
              runNextFromQueue();
            }
          } else {
            setTransferProgress(pct);
          }
        }, 250);
        timersRef.current.add(timer);
      };

      if (req.protocol === 'air-drop' && phaseRef.current !== 'active-air-drop') {
        updatePhase('acquiring-air-drop');
        const acqTimer = window.setTimeout(() => {
          timersRef.current.delete(acqTimer);
          beginTransferPhase();
        }, 380);
        timersRef.current.add(acqTimer);
      } else {
        beginTransferPhase();
      }
    },
    [completeInboundArrival, pushLog, receiveAnimEnabled, runNextFromQueue, triggerReceiveFeedback, updatePhase],
  );
  startExecutionRef.current = startExecution;

  const enqueueOrRun = useCallback(
    (req: TransferRequest, autoPresent: boolean) => {
      if (phaseRef.current === 'idle-windows-owned') {
        startExecution(req, autoPresent);
      } else {
        queueRef.current.push(req);
        setPendingQueue([...queueRef.current]);
        pushLog('warn', `单网卡正忙，已将 ${req.peerName} 排入队列 #${queueRef.current.length}`);
      }
    },
    [pushLog, startExecution],
  );

  const receiveIncomingOffer = useCallback(
    (req: TransferRequest) => {
      if (doNotDisturb) {
        pushLog('warn', `会议免打扰已开启，已静默拒绝 ${req.peerName} 的传输请求`);
        void invokeDesktop('reject_transfer', { transferId: req.id });
        return;
      }
      const threshold = RSSI_THRESHOLDS[rssiPreset].dbm;
      if (rssiPreset !== 'disabled' && req.rssiDbm !== null && req.rssiDbm < threshold) {
        setBlockedCount((c) => c + 1);
        pushLog('warn', `超出接收距离范围 (${RSSI_THRESHOLDS[rssiPreset].label})，已拦截 ${req.peerName}`);
        void invokeDesktop('reject_transfer', { transferId: req.id });
        return;
      }
      if (autoAccept) {
        enqueueOrRun(req, false);
        return;
      }
      setAwaitingApproval((prev) => (prev.some((x) => x.id === req.id) ? prev : [...prev, req]));
      if (receiveAnimEnabled && !activeTransfer) {
        setGlowMeta({
          senderName: req.peerName,
          fileNames: req.fileNames,
          fileCategory: categoryOf(req.fileNames[0] ?? ''),
          protocol: req.protocol,
        });
        setTransferProgress(6);
        setGlowStage('receiving');
      }
      pushLog('info', `收到来件待确认：${req.peerName}`);
    },
    [activeTransfer, autoAccept, doNotDisturb, enqueueOrRun, pushLog, receiveAnimEnabled, rssiPreset],
  );
  receiveOfferRef.current = receiveIncomingOffer;

  const handleApprove = (req: TransferRequest, autoPresent: boolean) => {
    setAwaitingApproval((prev) => prev.filter((item) => item.id !== req.id));
    void invokeDesktop('approve_transfer', { transferId: req.id });
    enqueueOrRun(req, autoPresent || autoPresentOnApprove);
  };

  const handleReject = (req: TransferRequest) => {
    setAwaitingApproval((prev) => {
      const next = prev.filter((item) => item.id !== req.id);
      if (next.length === 0 && !activeTransfer) {
        setGlowStage('idle');
        setTransferProgress(0);
      }
      return next;
    });
    void invokeDesktop('reject_transfer', { transferId: req.id });
    pushLog('warn', `已拒绝来自 ${req.peerName} 的文件`);
  };

  const handlePurgeSession = () => {
    const count = files.length;
    files.forEach((f) => {
      if (f.previewUrl && f.previewUrl.startsWith('blob:')) {
        revokeBlobUrl(f.previewUrl);
        blobUrlsRef.current.delete(f.previewUrl);
      }
    });
    setPresentingFileId(null);
    setRelayTargetFile(null);
    setFiles([]);
    setCategoryFilter('all');
    void invokeDesktop('purge_session');
    pushLog('success', `已清空 ${count} 份会议临时文件并轮换全新会话目录。`);
  };

  const handleRemoveSingleFile = (fileId: string) => {
    setFiles((prev) => {
      const target = prev.find((f) => f.id === fileId);
      if (target?.previewUrl && target.previewUrl.startsWith('blob:')) {
        revokeBlobUrl(target.previewUrl);
        blobUrlsRef.current.delete(target.previewUrl);
      }
      return prev.filter((f) => f.id !== fileId);
    });
    if (presentingFileId === fileId) setPresentingFileId(null);
  };

  const handleTogglePin = (fileId: string) => {
    setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, pinned: !f.pinned } : f)));
  };

  const handleOpenNative = (file: BoardFile) => {
    if (isTauriRuntime()) {
      void invokeDesktop('open_file_native', { localPath: file.localPath });
    } else {
      setPresentingFileId(file.id);
    }
    pushLog('info', `直接打开文件：${file.name}`);
  };

  const handleOpenFolder = (file: BoardFile) => {
    if (isTauriRuntime()) {
      void invokeDesktop('open_containing_folder', { localPath: file.localPath });
    } else {
      triggerReceiveFeedback('已定位所在文件夹', file.localPath);
    }
    pushLog('info', `打开文件所在文件夹：${file.localPath}`);
  };

  const handleOpenSessionFolder = () => {
    if (isTauriRuntime()) {
      void invokeDesktop('open_session_folder');
    } else {
      triggerReceiveFeedback('会议接收目录', runtimeDiag?.sessionDir ?? '%LOCALAPPDATA%\\MeepSend\\sessions\\active');
    }
    pushLog('info', '打开本次会议临时接收文件夹');
  };

  const handleRestartEngines = async () => {
    setShowStatusMenu(false);
    if (!isTauriRuntime()) {
      triggerReceiveFeedback('引擎自检完成', '当前为浏览器预览模式');
      return;
    }
    const msg = await invokeDesktop<string>('start_live_engines');
    const refreshed = await invokeDesktop<RuntimeDiagnostics>('get_runtime_diagnostics');
    if (refreshed) setRuntimeDiag(refreshed);
    if (msg) {
      triggerReceiveFeedback('底层引擎已重启', msg);
      pushLog('success', msg);
    }
  };

  const handleToggleLooking = () => {
    const next = !lookingPeers;
    setLookingPeers(next);
    if (isTauriRuntime()) {
      void invokeDesktop('set_airdrop_looking', { enabled: next });
      if (!next) setDiscoveredPeers([]);
      pushLog('info', next ? '已开启主动扫描附近 Apple 设备' : '已暂停主动扫描附近设备');
    } else {
      if (next) {
        setDiscoveredPeers([
          { id: 'sim-iphone', name: 'iPhone 18 Pro', model: 'iPhone', protocol: 'air-drop' },
          { id: 'sim-mac', name: 'MacBook Pro', model: 'MacBookPro', protocol: 'air-drop' },
        ]);
      } else {
        setDiscoveredPeers([]);
      }
    }
  };

  const handleSelectPeer = (peer: DiscoveredPeer) => {
    if (files.length === 0) {
      triggerReceiveFeedback(`向 ${peer.name} 发送`, '请先点击「添加文件」或拖入要发送的文件');
      fileInputRef.current?.click();
      return;
    }
    const targetFile = files[0];
    if (isTauriRuntime() && !targetFile.localPath.startsWith('%LOCALAPPDATA%')) {
      void invokeDesktop('send_files_to_peer', {
        peerId: peer.id,
        filePaths: [targetFile.localPath],
      });
      triggerReceiveFeedback(`正在发送给 ${peer.name}`, targetFile.name);
      pushLog('info', `已向 ${peer.name} 发起 AirDrop 发送：${targetFile.name}`);
    } else {
      handleConfirmRelay([targetFile], peer.protocol);
    }
  };

  const handleConfirmRelay = (selectedFiles: BoardFile[], targetProtocol: TransferProtocol) => {
    setRelayTargetFile(null);
    const totalBytes = selectedFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    const req: TransferRequest = {
      id: `out-${Date.now()}`,
      protocol: targetProtocol,
      direction: 'outbound',
      peerId: targetProtocol === 'air-drop' ? 'nearby-apple' : 'nearby-xiaomi',
      peerName: targetProtocol === 'air-drop' ? '附近苹果设备 (AirDrop)' : '附近小米/安卓设备 (互传)',
      peerBrand: targetProtocol === 'air-drop' ? 'Apple' : 'Xiaomi',
      rssiDbm: null,
      fileNames: selectedFiles.map((f) => f.name),
      totalBytes,
      createdAtMs: Date.now(),
    };
    enqueueOrRun(req, false);
  };

  const handleSaveQuickNote = useCallback(
    async (title: string, content: string, originLabel?: string) => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
      const safeTitle = title.replace(/[\\/:*?"<>|]/g, '_');
      const fileName = `${safeTitle}_${hhmm}.md`;

      let noteFile: BoardFile | null = null;
      if (isTauriRuntime()) {
        const saved = await invokeDesktop<BoardFile>('save_text_note', { title: `${safeTitle}_${hhmm}`, content });
        if (saved) {
          noteFile = {
            ...saved,
            category: 'note',
            protocol: 'local-board',
            senderName: originLabel ?? `${boardName} · 离线速记`,
            textContent: content,
          };
        }
      }

      if (!noteFile) {
        const byteSize = new TextEncoder().encode(content).length;
        noteFile = {
          id: `note-${Date.now()}`,
          name: fileName,
          localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${fileName}`,
          sizeBytes: byteSize,
          category: 'note',
          senderName: originLabel ?? `${boardName} · 离线速记`,
          protocol: 'local-board',
          receivedAtMs: Date.now(),
          textContent: content,
        };
      }

      setFiles((prev) => [noteFile!, ...prev]);
      setShowQuickNote(false);
      triggerReceiveFeedback(
        originLabel ? '已粘贴文本卡片' : '已生成离线会议纪要',
        noteFile.name,
        [noteFile.id],
        noteFile.id,
      );
      pushLog('success', `${originLabel ? '已接收剪贴板文本' : '已生成离线会议纪要'}：${noteFile.name}`);
    },
    [boardName, pushLog, triggerReceiveFeedback],
  );

  const handlePickFiles = useCallback(async () => {
    if (isTauriRuntime()) {
      const picked = await invokeDesktop<PickedLocalFile[]>('pick_local_files');
      if (picked && picked.length > 0) {
        const imported: BoardFile[] = picked.map((p, idx) => ({
          id: `win-${Date.now()}-${idx}`,
          name: p.name,
          localPath: p.path,
          sizeBytes: p.sizeBytes,
          category: categoryOf(p.name),
          senderName: '本机已选文件',
          protocol: 'local-board',
          receivedAtMs: Date.now(),
        }));
        setFiles((prev) => [...imported, ...prev]);
        triggerReceiveFeedback(
          imported.length > 1 ? `已添加 ${imported.length} 份本地文件` : '已添加本地文件',
          `${imported[0].name}（点击雷达设备可离线发回）`,
          imported.map((f) => f.id),
          imported[0]?.id,
        );
        pushLog('success', `已选取 ${imported.length} 份本机文件：${imported.map((f) => f.name).join('、')}`);
        return;
      }
      if (picked) return;
    }
    fileInputRef.current?.click();
  }, [pushLog, triggerReceiveFeedback]);

  const handleCopyTextContent = useCallback(
    async (file: BoardFile) => {
      const text = file.textContent ?? file.localPath;
      try {
        await navigator.clipboard.writeText(text);
        triggerReceiveFeedback('已复制到剪贴板', file.textContent ? file.name : file.localPath);
      } catch {
        triggerReceiveFeedback('复制失败', '当前环境限制访问系统剪贴板');
      }
    },
    [triggerReceiveFeedback],
  );

  const handleSaveAnnotatedSnapshot = (snapshot: BoardFile) => {
    setFiles((prev) => [snapshot, ...prev]);
    pushLog('success', `已保存演示批注快照：${snapshot.name}`);
  };

  const importLocalFileList = useCallback(
    async (fileList: FileList | File[]) => {
      const arr = Array.from(fileList);
      if (arr.length === 0) return;

      const imported: BoardFile[] = await Promise.all(
        arr.map(async (f, idx) => {
          const cat = categoryOf(f.name);
          let previewUrl: string | undefined;
          let textContent: string | undefined;

          if (cat === 'image') {
            previewUrl = URL.createObjectURL(f);
            blobUrlsRef.current.add(previewUrl);
          } else if (cat === 'note' && f.size < 256_000) {
            try {
              textContent = await f.text();
            } catch {
              textContent = undefined;
            }
          }

          return {
            id: `local-${Date.now()}-${idx}`,
            name: f.name,
            localPath: f.name,
            sizeBytes: f.size,
            category: cat,
            senderName: '本机导入',
            protocol: 'local-board',
            receivedAtMs: Date.now(),
            previewUrl,
            textContent,
          };
        }),
      );

      setFiles((prev) => [...imported, ...prev]);
      triggerReceiveFeedback(
        imported.length > 1 ? `已添加 ${imported.length} 份本机文件` : '已添加本机文件',
        imported.map((f) => f.name).join('、'),
        imported.map((f) => f.id),
        imported[0]?.id,
      );
      pushLog('success', `已导入 ${imported.length} 份本机文件`);
    },
    [pushLog, triggerReceiveFeedback],
  );

  // Global Ctrl+V clipboard paste support (files, screenshots, and plain text snippets like LocalSend/PairDrop)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        e.preventDefault();
        void importLocalFileList(items);
        return;
      }
      const text = e.clipboardData?.getData('text/plain')?.trim();
      if (text) {
        e.preventDefault();
        void handleSaveQuickNote('剪贴板文本', text, '剪贴板快贴');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleSaveQuickNote, importLocalFileList]);

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragHovering(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragHovering(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragHovering(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void importLocalFileList(e.dataTransfer.files);
    }
  };

  const handleBoardNameChange = (name: string) => {
    setBoardName(name);
    void invokeDesktop('set_board_name', { name });
  };

  const handleDoNotDisturbChange = (next: boolean) => {
    setDoNotDisturb(next);
    void invokeDesktop('set_dnd', { enabled: next });
  };

  const handleAutoAcceptChange = (next: boolean) => {
    setAutoAccept(next);
    void invokeDesktop('set_auto_accept', { enabled: next });
    pushLog('info', next ? '已开启会议自动接收（传完直接弹出操作窗）' : '已切换为手动确认接收模式');
  };

  const handleRssiPresetChange = (key: RssiPreset) => {
    setRssiPreset(key);
    void invokeDesktop('set_rssi_preset', { preset: key });
    pushLog('info', `接收距离范围切换为：${RSSI_THRESHOLDS[key].label}`);
  };

  const handleIdleKeepaliveChange = (secs: number) => {
    setIdleKeepaliveSecs(secs);
    void invokeDesktop('set_idle_seconds', { seconds: secs });
  };

  const handleResetDefaults = () => {
    setDesignStyle('liquid-glass');
    setLiquidAccent('crystal-blue');
    setClaudeAccent('cosmic');
    setGoogleAccent('google-blue');
    setColorMode('light');
    handleBoardNameChange('3楼 · 创新大会议室');
    handleDoNotDisturbChange(false);
    handleAutoAcceptChange(false);
    setReceiveAnimEnabled(true);
    setAutoPresentOnApprove(false);
    setLaunchMinimizedOnBoot(false);
    handleRssiPresetChange('standard-room');
    setAutoPurgeMins(60);
    handleIdleKeepaliveChange(15);
    pushLog('info', '已恢复 Liquid Glass 纯白默认外观与围栏设置。');
  };

  // One-click live preview of the 3-stage Apple Intelligence animation
  const runDemoAnimation = () => {
    const demoReq: TransferRequest = {
      id: `demo-${Date.now()}`,
      protocol: 'air-drop',
      direction: 'inbound',
      peerId: 'iphone-demo',
      peerName: 'iPhone 18 Pro',
      peerBrand: 'Apple',
      rssiDbm: -46,
      fileNames: ['2026_文物修复方案演示.pptx'],
      totalBytes: 18_400_000,
      createdAtMs: Date.now(),
    };
    enqueueOrRun(demoReq, false);
  };

  const simApple = () =>
    receiveIncomingOffer({
      id: `ap-${Date.now()}`,
      protocol: 'air-drop',
      direction: 'inbound',
      peerId: 'iphone-speaker',
      peerName: '林经理的 iPhone 16 Pro',
      peerBrand: 'Apple',
      rssiDbm: -51,
      fileNames: ['2026_Q4_产品路线图汇报.pptx'],
      totalBytes: 24_600_000,
      createdAtMs: Date.now(),
    });

  const simXiaomi = () =>
    receiveIncomingOffer({
      id: `mi-${Date.now()}`,
      protocol: 'xiaomi-mta-v1',
      direction: 'inbound',
      peerId: 'xiaomi-speaker',
      peerName: '陈工的 Xiaomi 17 Pro Max',
      peerBrand: 'Xiaomi',
      rssiDbm: -55,
      fileNames: ['硬件架构评审纪要.pdf', '现场实拍原型图.jpg'],
      totalBytes: 14_200_000,
      createdAtMs: Date.now(),
    });

  const simNeighborSpam = () =>
    receiveIncomingOffer({
      id: `far-${Date.now()}`,
      protocol: 'air-drop',
      direction: 'inbound',
      peerId: 'neighbor-room',
      peerName: '隔壁302会议室的 iPhone',
      peerBrand: 'Apple',
      rssiDbm: -79,
      fileNames: ['私人相册_IMG_9921.heic'],
      totalBytes: 4_800_000,
      createdAtMs: Date.now(),
    });

  const sortedFiles = useMemo(
    () =>
      [...files].sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return b.receivedAtMs - a.receivedAtMs;
      }),
    [files],
  );

  const visibleFiles = useMemo(() => {
    if (categoryFilter === 'all') return sortedFiles;
    if (categoryFilter === 'presentation') return sortedFiles.filter((f) => f.category === 'presentation');
    if (categoryFilter === 'doc-note') {
      return sortedFiles.filter((f) => f.category === 'document' || f.category === 'note');
    }
    return sortedFiles.filter((f) => f.category === 'image' || f.category === 'video');
  }, [categoryFilter, sortedFiles]);

  const presentingFile = useMemo(
    () => (presentingFileId ? files.find((f) => f.id === presentingFileId) ?? null : null),
    [files, presentingFileId],
  );

  const freshFileSet = useMemo(() => new Set(freshFileIds), [freshFileIds]);
  const currentApproval = awaitingApproval[0] ?? null;
  const phaseInfo = useMemo(() => PHASE_COPY[nicPhase], [nicPhase]);

  // Liquid Glass Dynamic Island Corner Capsule Mode
  if (collapsedDock) {
    return (
      <div className="fab-screen" data-design={designStyle} data-accent={activeAccent} data-mode={colorMode}>
        <div className={`corner-dock-shell lg-surface ${phaseInfo.busy ? 'dock-live' : ''}`}>
          <button
            className="corner-dock-main"
            onClick={() => setCollapsedDock(false)}
            title="展开 MeepSend 窗口"
          >
            <MeepBadge size={44} editorial={isEditorial} />
            <div style={{ textAlign: 'left' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                <span className={`status-pulse ${doNotDisturb ? 'muted' : phaseInfo.busy ? 'busy' : ''}`} />
                <span style={{ fontFamily: 'var(--ui-font-display)', fontSize: 16, fontWeight: 700 }}>
                  {boardName}
                </span>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--ui-supporting)', marginTop: 2 }}>
                {activeTransfer ? (
                  <>
                    传输中 <SlidingNumber value={transferProgress} suffix="%" /> · {activeTransfer.peerName}
                  </>
                ) : doNotDisturb ? (
                  '免打扰 · 点击展开'
                ) : (
                  <>
                    已就绪 · <SlidingNumber value={files.length} suffix=" 份文件" />
                  </>
                )}
              </div>
            </div>
          </button>

          <div className="corner-dock-actions">
            <button
              className={`ui-btn ui-btn-compact ${doNotDisturb ? 'ui-btn-danger' : 'ui-btn-surface'}`}
              onClick={() => handleDoNotDisturbChange(!doNotDisturb)}
            >
              {doNotDisturb ? '恢复接收' : '免打扰'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="board-page"
      data-design={designStyle}
      data-accent={activeAccent}
      data-mode={colorMode}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Subtle Chromium/WebView2 SVG Liquid Glass optical refraction filter */}
      <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <filter id="meep-liquid-refract" x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.012 0.012"
              numOctaves="2"
              seed="4"
              result="noise"
            />
            <feGaussianBlur in="noise" stdDeviation="1.2" result="smoothNoise" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="smoothNoise"
              scale="5"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      {/* Hidden local file picker */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) {
            void importLocalFileList(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {activeView === 'settings' ? (
        <Suspense fallback={null}>
          <SettingsView
            boardName={boardName}
            onBoardNameChange={handleBoardNameChange}
            designStyle={designStyle}
            onDesignStyleChange={setDesignStyle}
            liquidAccent={liquidAccent}
            onLiquidAccentChange={setLiquidAccent}
            claudeAccent={claudeAccent}
            onClaudeAccentChange={setClaudeAccent}
            googleAccent={googleAccent}
            onGoogleAccentChange={setGoogleAccent}
            colorMode={colorMode}
            onColorModeChange={setColorMode}
            doNotDisturb={doNotDisturb}
            onDoNotDisturbChange={handleDoNotDisturbChange}
            autoAccept={autoAccept}
            onAutoAcceptChange={handleAutoAcceptChange}
            receiveAnimEnabled={receiveAnimEnabled}
            onReceiveAnimEnabledChange={setReceiveAnimEnabled}
            autoPresentOnApprove={autoPresentOnApprove}
            onAutoPresentOnApproveChange={setAutoPresentOnApprove}
            launchMinimizedOnBoot={launchMinimizedOnBoot}
            onLaunchMinimizedOnBootChange={setLaunchMinimizedOnBoot}
            rssiPreset={rssiPreset}
            onRssiPresetChange={handleRssiPresetChange}
            blockedCount={blockedCount}
            autoPurgeMins={autoPurgeMins}
            onAutoPurgeMinsChange={setAutoPurgeMins}
            idleKeepaliveSecs={idleKeepaliveSecs}
            onIdleKeepaliveSecsChange={handleIdleKeepaliveChange}
            runtimeDiag={runtimeDiag}
            onOpenAudioTest={() => setShowAudioTest(true)}
            onOpenSessionFolder={handleOpenSessionFolder}
            onRestartEngines={() => void handleRestartEngines()}
            onResetDefaults={handleResetDefaults}
            onBack={() => setActiveView('home')}
          />
        </Suspense>
      ) : (
        <>
          {/* Ultra-Clean Minimalist Pure-White & Liquid Glass Top Bar */}
          <div className="topbar-wrap">
            <header className="minimal-topbar">
              <div className="minimal-brand-left" ref={statusMenuRef}>
                <MeepBadge size={38} editorial={isEditorial} />
                <div className="minimal-title-stack">
                  <div className="minimal-board-title" title="可在右上角「设置」中更改会议室名称">
                    {boardName}
                  </div>
                  <button
                    type="button"
                    className={`status-glass-pill ${showStatusMenu ? 'open' : ''}`}
                    onClick={() => setShowStatusMenu((v) => !v)}
                    aria-expanded={showStatusMenu}
                  >
                    <span className={`status-pulse ${doNotDisturb ? 'muted' : phaseInfo.busy ? 'busy' : ''}`} />
                    <span>
                      {doNotDisturb ? '免打扰' : autoAccept ? '自动接收' : phaseInfo.short}
                    </span>
                    <span className="pill-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>
                </div>

                {/* nekodrop-inspired Liquid Glass Quick Control Popover */}
                {showStatusMenu && (
                  <div className="status-popover lg-surface">
                    <div className="popover-row">
                      <div>
                        <div className="popover-label">允许接收文件</div>
                        <div className="popover-sub">关闭即进入会议免打扰</div>
                      </div>
                      <button
                        role="switch"
                        aria-checked={!doNotDisturb}
                        className={`ui-switch ui-switch-sm ${!doNotDisturb ? 'on' : ''}`}
                        onClick={() => handleDoNotDisturbChange(!doNotDisturb)}
                      >
                        <span className="ui-switch-thumb">{!doNotDisturb && <CheckIcon size={10} />}</span>
                      </button>
                    </div>

                    <div className="popover-row">
                      <div>
                        <div className="popover-label">会议自动接收</div>
                        <div className="popover-sub">免点确认，传完直接弹窗打开</div>
                      </div>
                      <button
                        role="switch"
                        aria-checked={autoAccept}
                        className={`ui-switch ui-switch-sm ${autoAccept ? 'on' : ''}`}
                        onClick={() => handleAutoAcceptChange(!autoAccept)}
                      >
                        <span className="ui-switch-thumb">{autoAccept && <CheckIcon size={10} />}</span>
                      </button>
                    </div>

                    <div className="popover-divider" />

                    <div className="popover-section-label">
                      <ShieldIcon size={12} /> 接收距离范围
                    </div>
                    <div className="popover-range-grid">
                      {(Object.keys(RSSI_THRESHOLDS) as RssiPreset[]).map((key) => (
                        <button
                          key={key}
                          type="button"
                          className={`popover-range-btn ${rssiPreset === key ? 'active' : ''}`}
                          onClick={() => handleRssiPresetChange(key)}
                        >
                          {RSSI_THRESHOLDS[key].label}
                        </button>
                      ))}
                    </div>

                    <div className="popover-divider" />

                    <div className="popover-theme-row" role="group" aria-label="深浅模式快速切换">
                      <button
                        type="button"
                        className={`popover-range-btn ${colorMode === 'light' ? 'active' : ''}`}
                        onClick={() => setColorMode('light')}
                      >
                        <SunIcon size={13} /> 纯白浅色
                      </button>
                      <button
                        type="button"
                        className={`popover-range-btn ${colorMode === 'dark' ? 'active' : ''}`}
                        onClick={() => setColorMode('dark')}
                      >
                        <MoonIcon size={13} /> 暗夜投影
                      </button>
                    </div>

                    <div className="popover-footer-actions">
                      <button
                        type="button"
                        className="popover-link-btn"
                        onClick={() => {
                          setShowStatusMenu(false);
                          handleOpenSessionFolder();
                        }}
                      >
                        <FolderIcon size={14} /> 打开接收文件夹
                      </button>
                      <button
                        type="button"
                        className="popover-link-btn"
                        onClick={() => void handleRestartEngines()}
                      >
                        <RadioIcon size={14} /> 重启引擎
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="minimal-icon-group">
                <button
                  type="button"
                  className="lg-icon-btn"
                  onClick={() => setShowAudioTest(true)}
                  title="音响测试"
                  aria-label="音响测试"
                >
                  <VolumeIcon size={17} />
                </button>
                <button
                  type="button"
                  className="lg-icon-btn"
                  onClick={() => setShowGuestGuide(true)}
                  title="大屏投送指引"
                  aria-label="大屏投送指引"
                >
                  <GuideIcon size={17} />
                </button>
                <button
                  type="button"
                  className="lg-icon-btn"
                  onClick={() => setActiveView('settings')}
                  title="设置"
                  aria-label="设置"
                >
                  <SettingsIcon size={17} />
                </button>
              </div>
            </header>
          </div>

          {/* Minimalist Pure-White Workspace */}
          <div className="board-shell minimal-shell">
            {/* Compact Live Transfer Status Strip (shown only when queuing or glow animation is disabled) */}
            {((activeTransfer && glowStage === 'idle') || pendingQueue.length > 0) && (
              <div className="live-transfer-bar lg-surface">
                <span className="ai-spectrum-dot" aria-hidden="true" />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="live-bar-title">
                    {activeTransfer ? `${activeTransfer.peerName} · ${phaseInfo.short}` : phaseInfo.title}
                  </div>
                  <div className="progress-track live-bar-track">
                    <div className="progress-fill" style={{ width: `${transferProgress}%` }} />
                  </div>
                </div>
                <span className="live-bar-pct">
                  <SlidingNumber value={transferProgress} suffix="%" />
                </span>
              </div>
            )}

            {/* Minimalist Pure-White Concentric Radar Hub (inspired by nekodrop) */}
            <RadarStage
              boardName={boardName}
              editorial={isEditorial}
              compact={files.length > 0}
              nicPhase={nicPhase}
              doNotDisturb={doNotDisturb}
              looking={lookingPeers}
              peers={discoveredPeers}
              onToggleLooking={handleToggleLooking}
              onSelectPeer={handleSelectPeer}
              onPickFiles={() => void handlePickFiles()}
              onOpenSessionFolder={handleOpenSessionFolder}
              onDemoAnimation={runDemoAnimation}
            />

            {/* Minimalist Received Files Area */}
            <main className="col-section files-section">
              <div className="section-header" style={{ flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2 className="section-title minimal-section-title">
                    最近收到{files.length > 0 ? `（${files.length}）` : ''}
                  </h2>
                  {files.length >= 2 && (
                    <div className="filter-bar" role="tablist" aria-label="文件筛选">
                      {(
                        [
                          { id: 'all', label: '全部' },
                          { id: 'presentation', label: 'PPT' },
                          { id: 'image', label: '图片' },
                        ] as { id: CategoryFilter; label: string }[]
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          role="tab"
                          aria-selected={categoryFilter === tab.id}
                          className={`filter-pill ${categoryFilter === tab.id ? 'active' : ''}`}
                          onClick={() => setCategoryFilter(tab.id)}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="lg-pill-btn"
                    onClick={() => setShowQuickNote(true)}
                    title="新建离线会议速记"
                  >
                    <NoteIcon size={13} />
                    速记
                  </button>
                  {files.length > 0 && (
                    <button
                      type="button"
                      className="lg-pill-btn lg-pill-danger"
                      onClick={handlePurgeSession}
                      title="结束会议 · 一键阅后即焚清空临时文件"
                    >
                      <TrashIcon size={13} />
                      清空
                    </button>
                  )}
                </div>
              </div>

              {files.length === 0 ? (
                <div className="minimal-empty-whisper">
                  还没有收到过文件 · 支持拖入文件或 Ctrl+V 粘贴截图/文本
                </div>
              ) : visibleFiles.length === 0 ? (
                <div className="minimal-empty-whisper">
                  当前分类下暂无文件 ·{' '}
                  <button type="button" className="inline-link-btn" onClick={() => setCategoryFilter('all')}>
                    查看全部
                  </button>
                </div>
              ) : (
                <div className="file-stack">
                  {visibleFiles.map((file) => (
                    <article
                      key={file.id}
                      className={`file-row lg-row ${freshFileSet.has(file.id) ? 'file-row-fresh' : ''}`}
                    >
                      <div
                        className="file-left"
                        onDoubleClick={() => handleOpenNative(file)}
                        title="双击直接打开文件"
                        style={{ cursor: 'pointer' }}
                      >
                        <div className={`file-tag ${file.category}`}>
                          {file.category === 'presentation'
                            ? 'PPT'
                            : file.category === 'image'
                              ? 'IMG'
                              : file.category === 'note'
                                ? '纪要'
                                : file.category === 'video'
                                  ? 'VID'
                                  : 'DOC'}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <div className="file-name">{file.name}</div>
                            {file.pinned && <span className="ui-chip ui-chip-primary">置顶</span>}
                          </div>
                          <div className="file-meta">
                            {file.senderName} · {protocolBadgeLabel(file.protocol)} · {formatBytes(file.sizeBytes)}
                          </div>
                        </div>
                      </div>
                      <div className="file-actions">
                        <button
                          className={`pin-btn ${file.pinned ? 'active' : ''}`}
                          onClick={() => handleTogglePin(file.id)}
                          title={file.pinned ? '取消置顶' : '置顶'}
                          aria-label={file.pinned ? '取消置顶' : '置顶'}
                        >
                          <PinIcon size={14} filled={Boolean(file.pinned)} />
                        </button>
                        {file.textContent && (
                          <button
                            className="ui-btn ui-btn-surface ui-btn-compact"
                            onClick={() => void handleCopyTextContent(file)}
                            title="一键复制文本内容"
                          >
                            <CopyIcon size={13} />
                            复制
                          </button>
                        )}
                        <button
                          className="ui-btn ui-btn-filled ui-btn-compact"
                          onClick={() => handleOpenNative(file)}
                          title="直接打开文件"
                        >
                          <ExternalOpenIcon size={14} />
                          打开
                        </button>
                        <button
                          className="ui-btn ui-btn-surface ui-btn-compact"
                          onClick={() => handleOpenFolder(file)}
                          title="打开所在文件夹"
                        >
                          <FolderIcon size={14} />
                          文件夹
                        </button>
                        <button
                          className="ui-btn ui-btn-tonal ui-btn-compact"
                          onClick={() => setPresentingFileId(file.id)}
                          title="大屏内置演示"
                        >
                          <PlayIcon size={12} />
                          演示
                        </button>
                        <button
                          className="ui-btn ui-btn-surface ui-btn-compact"
                          onClick={() => setRelayTargetFile(file)}
                          title="跨端发回"
                        >
                          <SendIcon size={13} />
                        </button>
                        <button
                          className="remove-icon-btn"
                          onClick={() => handleRemoveSingleFile(file.id)}
                          title="移除"
                          aria-label={`移除 ${file.name}`}
                        >
                          <CloseIcon size={14} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </main>

            {/* Collapsible Diagnostics & Simulator Drawer */}
            {showSimulator && (
              <section className="sim-drawer lg-surface">
                <div className="section-header">
                  <h2 className="section-title" style={{ fontSize: 14.5 }}>
                    调试模拟与引擎日志
                  </h2>
                  <button className="lg-pill-btn" onClick={() => setShowSimulator(false)}>
                    收起
                  </button>
                </div>
                <div className="sim-actions-row">
                  <button className="ui-btn ui-btn-tonal ui-btn-compact" onClick={simApple}>
                    模拟 iPhone 投送
                  </button>
                  <button className="ui-btn ui-btn-tonal ui-btn-compact" onClick={simXiaomi}>
                    模拟小米互传
                  </button>
                  <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={runDemoAnimation}>
                    直出三段动效
                  </button>
                  <button className="ui-btn ui-btn-danger ui-btn-compact" onClick={simNeighborSpam}>
                    模拟隔壁拦截
                  </button>
                </div>
                <div className="log-box" aria-live="polite">
                  {logs.map((entry) => (
                    <div key={entry.id} className={`log-row ${entry.level}`}>
                      [{entry.time}] {entry.text}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Slim Clean Footer */}
            <footer className="minimal-footer">
              <button
                type="button"
                className={`lg-pill-btn ${showSimulator ? 'active' : ''}`}
                onClick={() => setShowSimulator((v) => !v)}
              >
                <FlaskIcon size={13} />
                {showSimulator ? '隐藏日志' : '日志与模拟'}
              </button>

              <button type="button" className="lg-pill-btn" onClick={() => setCollapsedDock(true)}>
                <CollapseIcon size={13} />
                收起悬浮窗
              </button>
            </footer>
          </div>
        </>
      )}

      {/* Global Drag & Drop Liquid Glass Overlay */}
      {dragHovering && (
        <div className="dropzone-overlay">
          <div className="dropzone-box lg-surface">
            <UploadIcon size={36} />
            <div className="dropzone-title">松手即可添加文件</div>
            <div className="dropzone-sub">可立即在大屏演示，或点击雷达上的手机离线发出</div>
          </div>
        </div>
      )}

      {/* Privacy-First Incoming Approval Modal (Liquid Glass) */}
      {currentApproval && (
        <div className="scrim" role="dialog" aria-modal="true">
          <div className="dialog-card lg-surface">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className={`ui-chip ${currentApproval.protocol === 'air-drop' ? 'ui-chip-primary' : 'ui-chip-warn'}`}>
                {currentApproval.protocol === 'air-drop' ? 'Apple AirDrop' : '小米互传 MTA v1'}
              </span>
              {currentApproval.rssiDbm !== null && (
                <span className="ui-chip">信号 {currentApproval.rssiDbm} dBm</span>
              )}
            </div>

            <div>
              <div className="dialog-title">{currentApproval.peerName} 想向您发送文件</div>
              <div style={{ fontSize: 14.5, color: 'var(--ui-supporting)', marginTop: 8, fontVariantNumeric: 'tabular-nums' }}>
                {currentApproval.fileNames.join(' · ')}（{formatBytes(currentApproval.totalBytes)}）
              </div>
            </div>

            <div className="privacy-banner">
              <ShieldIcon size={17} />
              隐私保护：确认接收前不显示缩略图
            </div>

            <div className="dialog-actions">
              <button className="ui-btn ui-btn-surface" onClick={() => handleReject(currentApproval)}>
                拒绝
              </button>
              <button className="ui-btn ui-btn-filled" onClick={() => handleApprove(currentApproval, false)}>
                接受文件
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightweight Toast for Quick Actions */}
      {receiveToast && (
        <div key={receiveToast.id} className="receive-toast lg-surface" role="status" aria-live="polite">
          <span className="ai-spectrum-dot" aria-hidden="true" />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="receive-toast-title">{receiveToast.title}</div>
            <div className="receive-toast-detail">{receiveToast.detail}</div>
          </div>
          <button
            className="remove-icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={() => setReceiveToast(null)}
            aria-label="关闭提示"
          >
            <CloseIcon size={13} />
          </button>
        </div>
      )}

      {/* Apple Intelligence 3-Stage Luminous Perimeter Progress & Particle Convergence Overlay */}
      <TransferGlowOverlay
        stage={glowStage}
        progress={transferProgress}
        speedLabel={transferSpeedLabel}
        senderName={glowMeta.senderName}
        fileNames={glowMeta.fileNames}
        fileCategory={glowMeta.fileCategory}
        protocol={glowMeta.protocol}
        onConvergenceDone={handleConvergenceDone}
      />

      {/* Stage 3: Native Top-Layer Liquid Glass Arrival Modal (Open File / Reveal in Folder) */}
      <ReceivedActionDialog
        files={receivedActionFiles}
        onOpenFile={handleOpenNative}
        onOpenFolder={handleOpenFolder}
        onPresentInApp={(file) => setPresentingFileId(file.id)}
        onClose={() => setReceivedActionFiles([])}
      />

      {/* Lazy-loaded Secondary Overlays */}
      <Suspense fallback={null}>
        {showAudioTest && <AudioTestDialog onClose={() => setShowAudioTest(false)} />}

        {showGuestGuide && (
          <GuestGuideDialog
            boardName={boardName}
            editorial={isEditorial}
            rssiPreset={rssiPreset}
            doNotDisturb={doNotDisturb}
            onDisableDnd={() => handleDoNotDisturbChange(false)}
            onClose={() => setShowGuestGuide(false)}
          />
        )}

        {showQuickNote && (
          <QuickNoteDialog
            boardName={boardName}
            onClose={() => setShowQuickNote(false)}
            onSaveNote={handleSaveQuickNote}
          />
        )}

        {relayTargetFile && (
          <CrossRelayDialog
            initialFile={relayTargetFile}
            allFiles={sortedFiles}
            onClose={() => setRelayTargetFile(null)}
            onConfirmRelay={handleConfirmRelay}
          />
        )}

        {presentingFile && (
          <PresenterStage
            file={presentingFile}
            files={sortedFiles}
            boardName={boardName}
            onSelectFile={(nextFile) => setPresentingFileId(nextFile.id)}
            onOpenNative={handleOpenNative}
            onSaveSnapshot={handleSaveAnnotatedSnapshot}
            onOpenRelay={(f) => {
              setPresentingFileId(null);
              setRelayTargetFile(f);
            }}
            onClose={() => setPresentingFileId(null)}
          />
        )}
      </Suspense>
    </div>
  );
}
