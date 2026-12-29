// SPDX-License-Identifier: GPL-2.0-only
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloseIcon,
  CollapseIcon,
  ExternalOpenIcon,
  FlaskIcon,
  FolderIcon,
  GuideIcon,
  MeepBadge,
  NoteIcon,
  PinIcon,
  PlayIcon,
  RadioIcon,
  SendIcon,
  SettingsIcon,
  ShieldIcon,
  TrashIcon,
  UploadIcon,
  VolumeIcon,
} from './components/MeepMark';
import { ShinyBadge, SlidingNumber, SpotlightCard } from './components/MotionPrimitives';
import { GlowStage, TransferGlowOverlay } from './components/TransferGlowOverlay';
import { ReceivedActionDialog } from './components/ReceivedActionDialog';
import type {
  ClaudeAccent,
  ColorMode,
  DesignStyle,
  GoogleAccent,
  RuntimeDiagnostics,
} from './components/SettingsView';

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
import { invokeDesktop, isTauriRuntime } from './lib/bridge';
import {
  BoardFile,
  CoordinatorLog,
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

type PolledEngineEvent =
  | { kind: 'asked'; request: TransferRequest }
  | { kind: 'progress'; transferId: string; done: number; total: number | null }
  | { kind: 'stored'; transferId: string; files: BoardFile[] }
  | { kind: 'lost'; transferId: string; reason: string }
  | { kind: 'log'; level: 'info' | 'warn' | 'success'; message: string };

interface GlowMeta {
  senderName: string;
  fileNames: string[];
  fileCategory: FileCategory;
  protocol: TransferProtocol;
}

const STORAGE_KEY = 'meepsend_board_prefs_v2';

type CategoryFilter = 'all' | 'presentation' | 'doc-note' | 'image';

interface ReceiveToastState {
  id: string;
  title: string;
  detail: string;
  targetFileId?: string;
}

interface SavedPrefs {
  designStyle: DesignStyle;
  claudeAccent: ClaudeAccent;
  googleAccent: GoogleAccent;
  colorMode: ColorMode;
  boardName: string;
  rssiPreset: RssiPreset;
  autoPurgeMins: number;
  idleKeepaliveSecs: number;
  receiveAnimEnabled: boolean;
  autoPresentOnApprove: boolean;
  launchMinimizedOnBoot: boolean;
}

function loadPrefs(): Partial<SavedPrefs> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem('meepsend_board_prefs_v1');
    return raw ? (JSON.parse(raw) as Partial<SavedPrefs>) : {};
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

const PHASE_COPY: Record<NicPhase, { title: string; sub: string; busy: boolean }> = {
  'idle-windows-owned': {
    title: '单网卡就绪 · Windows 原厂驱动待命',
    sub: '小米互传 (MTA v1) 零延迟秒连 · 收到苹果蓝牙唤醒时自动瞬时切入 AirDrop',
    busy: false,
  },
  'acquiring-air-drop': {
    title: '正在切换通道 · 唤醒 Apple AirDrop',
    sub: '已暂停 MTA v1 新连接，等待 NekoDropService 接管无线网卡...',
    busy: true,
  },
  'active-air-drop': {
    title: 'Apple AirDrop 离线直传中',
    sub: '无需路由器 · 传输完成后自动归还 Windows 原厂驱动',
    busy: true,
  },
  'active-mta-v1': {
    title: '小米互传 (MTA v1) 离线直传中',
    sub: '直连临时 DIRECT-* 热点 · 无需路由器与小米账号',
    busy: true,
  },
  'releasing-to-windows': {
    title: 'AirDrop 已完成 · 正在归还网卡',
    sub: '网卡归还 Windows 后将自动续跑排队任务',
    busy: true,
  },
};

export default function App() {
  const initial = useMemo(() => loadPrefs(), []);

  const [activeView, setActiveView] = useState<'home' | 'settings'>('home');
  const [designStyle, setDesignStyle] = useState<DesignStyle>(initial.designStyle ?? 'claude');
  const [claudeAccent, setClaudeAccent] = useState<ClaudeAccent>(initial.claudeAccent ?? 'cosmic');
  const [googleAccent, setGoogleAccent] = useState<GoogleAccent>(initial.googleAccent ?? 'google-blue');
  const [colorMode, setColorMode] = useState<ColorMode>(initial.colorMode ?? 'light');

  const [boardName, setBoardName] = useState(initial.boardName ?? '3楼 · 创新大会议室');
  const [collapsedDock, setCollapsedDock] = useState(initial.launchMinimizedOnBoot ?? false);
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
  const [pendingQueue, setPendingQueue] = useState<TransferRequest[]>([]);
  const [awaitingApproval, setAwaitingApproval] = useState<TransferRequest[]>([]);
  const [files, setFiles] = useState<BoardFile[]>([]);
  const [presentingFileId, setPresentingFileId] = useState<string | null>(null);
  const [runtimeDiag, setRuntimeDiag] = useState<RuntimeDiagnostics | null>(null);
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
      text: 'MeepSend 单网卡协调器已就绪：已强制 NekoDropService 为 On-Demand + QuickRelease。',
    },
  ]);

  const queueRef = useRef<TransferRequest[]>([]);
  const phaseRef = useRef<NicPhase>('idle-windows-owned');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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

  const activeAccent = designStyle === 'claude' ? claudeAccent : googleAccent;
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

  // Debounced preference persistence (avoids synchronous storage writes on every keystroke)
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const payload: SavedPrefs = {
          designStyle,
          claudeAccent,
          googleAccent,
          colorMode,
          boardName,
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
    claudeAccent,
    googleAccent,
    colorMode,
    boardName,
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

  // Global Escape shortcut to dismiss active lightweight modal dialogs
  useEffect(() => {
    if (!showAudioTest && !showGuestGuide && !showQuickNote && !relayTargetFile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showAudioTest) setShowAudioTest(false);
      else if (showGuestGuide) setShowGuestGuide(false);
      else if (showQuickNote) setShowQuickNote(false);
      else if (relayTargetFile) setRelayTargetFile(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showAudioTest, showGuestGuide, showQuickNote, relayTargetFile]);

  const triggerReceiveFeedback = useCallback(
    (title: string, detail: string, newIds: string[] = [], targetFileId?: string) => {
      lastActivityRef.current = Date.now();
      if (!receiveAnimEnabled) return;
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
      }, 3800);

      if (newIds.length > 0) {
        setFreshFileIds(newIds);
        if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
        freshTimerRef.current = window.setTimeout(() => {
          setFreshFileIds([]);
          freshTimerRef.current = null;
        }, 2600);
      }
    },
    [receiveAnimEnabled],
  );

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;

    const bootstrapDesktop = async () => {
      // Sync persisted meeting-board settings down to the Rust host before spawning workers.
      if (initial.boardName) await invokeDesktop('set_board_name', { name: initial.boardName });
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
        pushLog('warn', '未检测到 nekodrop-engine.exe：请安装 nekodrop 或运行 scripts\\fetch-nekodrop-engine.ps1。');
      }
    };

    void bootstrapDesktop();
    return () => {
      cancelled = true;
    };
  }, [initial.boardName, initial.idleKeepaliveSecs, initial.rssiPreset, pushLog]);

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
    (
      arrivedFiles: BoardFile[],
      senderName: string,
      protocol: TransferProtocol,
      autoPresent: boolean,
    ) => {
      if (arrivedFiles.length === 0) return;
      const newIds = arrivedFiles.map((f) => f.id);
      setFiles((prev) => [...arrivedFiles, ...prev]);
      setFreshFileIds(newIds);
      if (freshTimerRef.current !== null) window.clearTimeout(freshTimerRef.current);
      freshTimerRef.current = window.setTimeout(() => {
        setFreshFileIds([]);
        freshTimerRef.current = null;
      }, 2600);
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

  // Poll live backend events (`asked` / `progress` / `stored` / `lost` / `log`) from `nekodrop-engine.exe`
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
          } else if (ev.kind === 'progress') {
            const pct =
              ev.total && ev.total > 0
                ? Math.min(99, Math.max(8, Math.round((ev.done / ev.total) * 100)))
                : null;
            setTransferProgress((prev) => (pct !== null ? pct : Math.min(95, Math.max(12, prev + 7))));
            if (receiveAnimEnabled) {
              setGlowStage((stage) => (stage === 'converging' ? stage : 'receiving'));
            }
          } else if (ev.kind === 'stored') {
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
    }, 320);

    return () => {
      alive = false;
      window.clearInterval(timerId);
    };
  }, [completeInboundArrival, pushLog, receiveAnimEnabled, updatePhase]);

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

      // Real desktop transfer driven by `nekodrop-engine.exe` stdout progress & stored events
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

        let pct = 14;
        const timer = window.setInterval(() => {
          pct += 18;
          if (pct >= 100) {
            window.clearInterval(timer);
            timersRef.current.delete(timer);
            setTransferProgress(100);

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
              triggerReceiveFeedback(
                '已离线回传至手机',
                `${req.peerName} · 共 ${req.fileNames.length} 份文件`,
              );
              pushLog('success', `已离线回传至 ${req.peerName}（共 ${req.fileNames.length} 份：${req.fileNames.join(', ')}）`);
            }

            if (req.protocol === 'air-drop') {
              const nextIsAirDrop = queueRef.current[0]?.protocol === 'air-drop';
              if (nextIsAirDrop) {
                pushLog('info', '下一任务同为 AirDrop，复用热态无线电无需还卡');
                runNextFromQueue();
              } else {
                updatePhase('releasing-to-windows');
                pushLog('info', `发送 transfer-done（保活 ${idleKeepaliveSecs}s），正在归还无线网卡给 Windows...`);
                const relTimer = window.setTimeout(() => {
                  timersRef.current.delete(relTimer);
                  pushLog('success', '网卡已归还 Windows（radio=off），解除 MTA v1 让权');
                  runNextFromQueue();
                }, 850);
                timersRef.current.add(relTimer);
              }
            } else {
              runNextFromQueue();
            }
          } else {
            setTransferProgress(pct);
          }
        }, 260);
        timersRef.current.add(timer);
      };

      if (req.protocol === 'air-drop' && phaseRef.current !== 'active-air-drop') {
        updatePhase('acquiring-air-drop');
        pushLog('info', '已通知 nekodrop-mtav1 radio_yield=true，唤醒 NekoDropService 接管网卡...');
        const acqTimer = window.setTimeout(() => {
          timersRef.current.delete(acqTimer);
          beginTransferPhase();
        }, 520);
        timersRef.current.add(acqTimer);
      } else {
        beginTransferPhase();
      }
    },
    [
      completeInboundArrival,
      idleKeepaliveSecs,
      pushLog,
      receiveAnimEnabled,
      runNextFromQueue,
      triggerReceiveFeedback,
      updatePhase,
    ],
  );
  startExecutionRef.current = startExecution;

  const enqueueOrRun = useCallback(
    (req: TransferRequest, autoPresent: boolean) => {
      if (phaseRef.current === 'idle-windows-owned') {
        startExecution(req, autoPresent);
      } else {
        queueRef.current.push(req);
        setPendingQueue([...queueRef.current]);
        pushLog(
          'warn',
          `单网卡正忙，已将 [${req.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'}] ${req.peerName} 排入队列 #${queueRef.current.length}`,
        );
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
        pushLog(
          'warn',
          `超出接收距离范围 (${RSSI_THRESHOLDS[rssiPreset].label})，已拦截隔壁设备 ${req.peerName} (${req.rssiDbm} dBm)`,
        );
        void invokeDesktop('reject_transfer', { transferId: req.id });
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
      pushLog('info', `收到来件待确认：${req.peerName} (${req.rssiDbm ?? '--'} dBm)`);
    },
    [activeTransfer, doNotDisturb, pushLog, receiveAnimEnabled, rssiPreset],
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
    pushLog('warn', `已在会议大屏拒绝来自 ${req.peerName} 的文件`);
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
    pushLog('success', `散会一键阅后即焚完成：已彻底清空 ${count} 个临时文件并轮换新会话目录。`);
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
    pushLog('info', '已从本次会议文件栏移除 1 项临时文件。');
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
      triggerReceiveFeedback('所在文件夹位置', file.localPath);
    }
    pushLog('info', `打开文件所在文件夹：${file.localPath}`);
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

  const handleSaveQuickNote = (title: string, content: string) => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}`;
    const safeTitle = title.replace(/[\\/:*?"<>|]/g, '_');
    const fileName = `${safeTitle}_${hhmm}.md`;
    const byteSize = new TextEncoder().encode(content).length;
    const noteFile: BoardFile = {
      id: `note-${Date.now()}`,
      name: fileName,
      localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${fileName}`,
      sizeBytes: byteSize,
      category: 'note',
      senderName: `${boardName} · 离线速记`,
      protocol: 'local-board',
      receivedAtMs: Date.now(),
      textContent: content,
    };
    setFiles((prev) => [noteFile, ...prev]);
    setShowQuickNote(false);
    triggerReceiveFeedback('已生成离线会议纪要', fileName, [noteFile.id], noteFile.id);
    pushLog('success', `已生成离线会议纪要：${fileName}（可直接发回苹果/小米手机）`);
  };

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
              // ignore text decode errors
            }
          }

          return {
            id: `local-${Date.now()}-${idx}`,
            name: f.name,
            localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${f.name}`,
            sizeBytes: f.size,
            category: cat,
            senderName: '本机大屏 / U盘导入',
            protocol: 'local-board',
            receivedAtMs: Date.now(),
            previewUrl,
            textContent,
          };
        }),
      );

      setFiles((prev) => [...imported, ...prev]);
      triggerReceiveFeedback(
        imported.length > 1 ? `已导入 ${imported.length} 份本机文件` : '本机文件已导入',
        imported.map((f) => f.name).join('、'),
        imported.map((f) => f.id),
        imported[0]?.id,
      );
      pushLog('success', `已从本机导入 ${imported.length} 份文件，可直接离线传给苹果与小米手机。`);
    },
    [pushLog, triggerReceiveFeedback],
  );

  const hasBlockingOverlay = Boolean(
    showAudioTest || showGuestGuide || showQuickNote || relayTargetFile || presentingFileId || awaitingApproval.length > 0,
  );

  // Drag-and-drop handlers for local PC / USB files (ignored when an overlay dialog handles its own files)
  const handleDragEnter = (e: React.DragEvent) => {
    if (hasBlockingOverlay || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setDragHovering(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (hasBlockingOverlay || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (hasBlockingOverlay || !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) setDragHovering(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    if (hasBlockingOverlay) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setDragHovering(false);
    if (e.dataTransfer.files.length > 0) {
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

  const handleRssiPresetChange = (key: RssiPreset) => {
    setRssiPreset(key);
    void invokeDesktop('set_rssi_preset', { preset: key });
    pushLog('info', `接收距离范围切换为：${RSSI_THRESHOLDS[key].label}（${RSSI_THRESHOLDS[key].desc}）`);
  };

  const handleIdleKeepaliveChange = (secs: number) => {
    setIdleKeepaliveSecs(secs);
    void invokeDesktop('set_idle_seconds', { seconds: secs });
    pushLog('info', `单网卡 AirDrop 热态保活已设为 ${secs} 秒。`);
  };

  const handleResetDefaults = () => {
    setDesignStyle('claude');
    setClaudeAccent('cosmic');
    setGoogleAccent('google-blue');
    setColorMode('light');
    handleBoardNameChange('3楼 · 创新大会议室');
    handleDoNotDisturbChange(false);
    setReceiveAnimEnabled(true);
    setAutoPresentOnApprove(false);
    setLaunchMinimizedOnBoot(false);
    handleRssiPresetChange('standard-room');
    setAutoPurgeMins(60);
    handleIdleKeepaliveChange(15);
    pushLog('info', '已恢复默认外观风格与会议室围栏配置。');
  };

  // Simulator helpers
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

  const simDualConflict = () => {
    const miReq: TransferRequest = {
      id: `mi-race-${Date.now()}`,
      protocol: 'xiaomi-mta-v1',
      direction: 'inbound',
      peerId: 'xiaomi-race',
      peerName: '小米 15 Ultra (并发测试)',
      peerBrand: 'Xiaomi',
      rssiDbm: -54,
      fileNames: ['客户方案报价表.xlsx'],
      totalBytes: 6_400_000,
      createdAtMs: Date.now(),
    };
    const apReq: TransferRequest = {
      id: `ap-race-${Date.now() + 1}`,
      protocol: 'air-drop',
      direction: 'inbound',
      peerId: 'iphone-race',
      peerName: 'iPad Pro (排队测试)',
      peerBrand: 'Apple',
      rssiDbm: -49,
      fileNames: ['UI交互演示稿.key'],
      totalBytes: 31_800_000,
      createdAtMs: Date.now(),
    };
    pushLog('info', '模拟双手机同时到达：触发单网卡让权队列');
    enqueueOrRun(miReq, false);
    enqueueOrRun(apReq, false);
  };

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

  // Sort pinned files first, then apply category filter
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

  // Enhanced Interactive Cult UI Dynamic Island Corner Dock Mode
  if (collapsedDock) {
    return (
      <div className="fab-screen" data-design={designStyle} data-accent={activeAccent} data-mode={colorMode}>
        <div className={`corner-dock-shell texture-rim ${phaseInfo.busy ? 'dock-live' : ''}`}>
          <button
            className="corner-dock-main"
            onClick={() => setCollapsedDock(false)}
            title="展开 MeepSend 大屏面板"
          >
            <MeepBadge size={48} editorial={isEditorial} />
            <div style={{ textAlign: 'left' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`status-pulse ${doNotDisturb ? 'muted' : phaseInfo.busy ? 'busy' : ''}`} />
                <span style={{ fontFamily: 'var(--ui-font-display)', fontSize: 18, fontWeight: 600 }}>
                  {boardName}
                </span>
              </div>
              <div style={{ fontSize: 13.5, color: 'var(--ui-supporting)', marginTop: 2 }}>
                {activeTransfer ? (
                  <>
                    传输中 <SlidingNumber value={transferProgress} suffix="%" /> · {activeTransfer.peerName}
                  </>
                ) : doNotDisturb ? (
                  '免打扰已开启 · 点击展开'
                ) : (
                  <>
                    离线待命中 · 已有 <SlidingNumber value={files.length} suffix=" 份会议文件" />
                  </>
                )}
              </div>
            </div>
          </button>

          <div className="corner-dock-actions">
            <button
              className={`ui-btn ui-btn-compact ${doNotDisturb ? 'ui-btn-danger' : 'ui-btn-surface'}`}
              style={{ minHeight: 42, padding: '0 12px', fontSize: 13 }}
              onClick={() => handleDoNotDisturbChange(!doNotDisturb)}
            >
              {doNotDisturb ? '解除免打扰' : '免打扰'}
            </button>
            <button
              className="ui-btn ui-btn-surface ui-btn-compact"
              style={{ minHeight: 42, padding: '0 12px', fontSize: 13 }}
              onClick={() => {
                setCollapsedDock(false);
                setShowAudioTest(true);
              }}
            >
              <VolumeIcon size={15} />
              音响测试
            </button>
            <button
              className="ui-btn ui-btn-tonal ui-btn-compact"
              style={{ minHeight: 42, padding: '0 12px', fontSize: 13 }}
              onClick={() => {
                setCollapsedDock(false);
                setShowGuestGuide(true);
              }}
            >
              <GuideIcon size={15} />
              投送指引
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
      {/* Hidden local file picker for Board/USB-to-Phone offline sending */}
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
            claudeAccent={claudeAccent}
            onClaudeAccentChange={setClaudeAccent}
            googleAccent={googleAccent}
            onGoogleAccentChange={setGoogleAccent}
            colorMode={colorMode}
            onColorModeChange={setColorMode}
            doNotDisturb={doNotDisturb}
            onDoNotDisturbChange={handleDoNotDisturbChange}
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
            onResetDefaults={handleResetDefaults}
            onBack={() => setActiveView('home')}
          />
        </Suspense>
      ) : (
        <>
          {/* Ultra-Clean Meeting Board Top App Bar */}
          <div className="topbar-wrap">
            <header className="topbar">
              <div className="brand-row">
                <MeepBadge size={58} editorial={isEditorial} />
                <div style={{ minWidth: 0 }}>
                  <div className="board-title-display" title="可在右上角「设置」中修改会议室名称">
                    {boardName}
                  </div>
                  <div className="brand-meta">
                    <ShinyBadge>免联网离线直连</ShinyBadge>
                    <span className="ui-chip">Apple AirDrop</span>
                    <span className="ui-chip">小米互传 · MTA v1</span>
                    {doNotDisturb && <span className="ui-chip ui-chip-warn">免打扰已开启</span>}
                  </div>
                </div>
              </div>

              <div className="topbar-controls">
                <button
                  className="ui-btn ui-btn-surface"
                  onClick={() => setShowAudioTest(true)}
                  title="上传本地音频文件或使用校准音测试会议室音响音量"
                >
                  <VolumeIcon />
                  音响测试
                </button>
                <button
                  className="ui-btn ui-btn-surface"
                  onClick={() => setShowGuestGuide(true)}
                  title="全屏放大展示会议室名称与投送步骤（6米远距可视）"
                >
                  <GuideIcon />
                  投送指引
                </button>
                <button
                  className="ui-btn ui-btn-surface"
                  onClick={() => setActiveView('settings')}
                  title="外观风格、强调色与会议室安全围栏设置"
                >
                  <SettingsIcon />
                  设置
                </button>
              </div>
            </header>
          </div>

          {/* Focused Full-Width Meeting Workspace */}
          <div className="board-shell">
            {/* Single-NIC Live Status Banner with Aceternity Moving Border when busy + Spotlight hover */}
            <SpotlightCard className="status-banner" activeGlow={phaseInfo.busy}>
              <div className="status-left">
                <div className={`status-icon-box ${phaseInfo.busy ? 'busy' : ''}`}>
                  <RadioIcon size={22} />
                </div>
                <div>
                  <div className="status-title">{phaseInfo.title}</div>
                  <div className="status-sub">{phaseInfo.sub}</div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                {activeTransfer ? (
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 14.5, fontWeight: 700, marginBottom: 6, fontVariantNumeric: 'tabular-nums' }}>
                      {activeTransfer.peerName} · <SlidingNumber value={transferProgress} suffix="%" />
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${transferProgress}%` }} />
                    </div>
                  </div>
                ) : (
                  <span className="ui-chip">
                    <ShieldIcon size={14} />
                    接收范围：{RSSI_THRESHOLDS[rssiPreset].label}
                    {blockedCount > 0 ? ` · 已拦截 ${blockedCount}` : ''}
                  </span>
                )}
                {pendingQueue.length > 0 && (
                  <span className="ui-chip ui-chip-warn">单卡排队中：{pendingQueue.length} 项</span>
                )}
              </div>
            </SpotlightCard>

            {/* Full-Width Focused Meeting Files Area */}
            <main className="col-section">
              <div className="section-header" style={{ flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <h2 className="section-title">
                    本次会议文件（<SlidingNumber value={files.length} />）
                  </h2>
                  {files.length >= 2 && (
                    <div className="filter-bar" role="tablist" aria-label="会议文件分类筛选">
                      {(
                        [
                          { id: 'all', label: '全部' },
                          { id: 'presentation', label: '演示稿' },
                          { id: 'doc-note', label: '文档与纪要' },
                          { id: 'image', label: '图片与快照' },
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

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    className="ui-btn ui-btn-surface ui-btn-compact"
                    onClick={() => fileInputRef.current?.click()}
                    title="从大屏本机或 U 盘导入文件，离线传给参会者手机"
                  >
                    <UploadIcon size={17} />
                    本机导入
                  </button>
                  <button
                    className="ui-btn ui-btn-surface ui-btn-compact"
                    onClick={() => setShowQuickNote(true)}
                    title="在大屏上快速记录会议结论或行动项并离线分发"
                  >
                    <NoteIcon size={17} />
                    会议速记
                  </button>
                  <button
                    className="ui-btn ui-btn-danger ui-btn-compact"
                    onClick={handlePurgeSession}
                    disabled={files.length === 0}
                  >
                    <TrashIcon />
                    结束会议 · 一键阅后即焚
                  </button>
                </div>
              </div>

              {files.length === 0 ? (
                <SpotlightCard className="empty-board">
                  <MeepBadge size={66} editorial={isEditorial} />
                  <h3>无需连 Wi-Fi，手机直接把文件传上大屏</h3>
                  <p>
                    参会者打开手机蓝牙和 Wi-Fi 开关，无需加入公司网络、无需安装任何 App，直接投送至{' '}
                    <strong>{boardName}</strong>；也可直接把大屏桌面/U 盘文件拖入此窗口离线发给手机。
                  </p>
                  <div className="guide-pair">
                    <div className="guide-tile texture-rim">
                      <div className="guide-tile-title">苹果 iPhone / iPad / Mac</div>
                      <div className="guide-tile-body">选中文件 → 点「共享」→「隔空投送」→ 选择本会议室大屏名称</div>
                    </div>
                    <div className="guide-tile texture-rim">
                      <div className="guide-tile-title">小米 / 红米 / vivo / 荣耀</div>
                      <div className="guide-tile-body">打开「小米互传 / 互传」→ 选中文件点「发送」→ 选择本会议室大屏</div>
                    </div>
                  </div>
                </SpotlightCard>
              ) : visibleFiles.length === 0 ? (
                <div className="empty-board" style={{ padding: '36px 24px' }}>
                  <p>当前分类下暂无文件。</p>
                  <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={() => setCategoryFilter('all')}>
                    显示全部 {files.length} 份会议文件
                  </button>
                </div>
              ) : (
                <div className="file-stack">
                  {visibleFiles.map((file) => (
                    <article key={file.id} className={`file-row ${freshFileSet.has(file.id) ? 'file-row-fresh' : ''}`}>
                      <div className="file-left">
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
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div className="file-name">{file.name}</div>
                            {file.pinned && <span className="ui-chip ui-chip-primary">置顶待讲</span>}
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
                          title={file.pinned ? '取消置顶' : '置顶到待讲最前'}
                          aria-label={file.pinned ? '取消置顶' : '置顶到待讲最前'}
                        >
                          <PinIcon size={15} filled={Boolean(file.pinned)} />
                        </button>
                        <button
                          className="ui-btn ui-btn-filled ui-btn-compact"
                          onClick={() => handleOpenNative(file)}
                          title="使用系统默认应用直接打开文件"
                        >
                          <ExternalOpenIcon size={15} />
                          打开
                        </button>
                        <button
                          className="ui-btn ui-btn-surface ui-btn-compact"
                          onClick={() => handleOpenFolder(file)}
                          title="打开文件所在的系统文件夹并选中该文件"
                        >
                          <FolderIcon size={15} />
                          文件夹
                        </button>
                        <button
                          className="ui-btn ui-btn-tonal ui-btn-compact"
                          onClick={() => setPresentingFileId(file.id)}
                          title="在 MeepSend 内全屏批注演示"
                        >
                          <PlayIcon size={13} />
                          演示
                        </button>
                        <button
                          className="ui-btn ui-btn-surface ui-btn-compact"
                          onClick={() => setRelayTargetFile(file)}
                          title="支持苹果 AirDrop 与小米互传跨生态接力发回或批量打包"
                        >
                          <SendIcon size={14} />
                          发回
                        </button>
                        <button
                          className="remove-icon-btn"
                          onClick={() => handleRemoveSingleFile(file.id)}
                          title="仅移除此文件"
                          aria-label={`移除 ${file.name}`}
                        >
                          <CloseIcon size={15} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </main>

            {/* Collapsible Simulator Drawer */}
            {showSimulator && (
              <section className="sim-drawer">
                <div className="section-header">
                  <h2 className="section-title" style={{ fontSize: 17 }}>交互模拟器与单网卡调度日志</h2>
                  <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={() => setShowSimulator(false)}>
                    收起模拟面板
                  </button>
                </div>
                <div className="sim-actions-row">
                  <button className="ui-btn ui-btn-tonal" onClick={simApple}>
                    模拟 iPhone 传 PPT
                  </button>
                  <button className="ui-btn ui-btn-tonal" onClick={simXiaomi}>
                    模拟小米传 PDF/图
                  </button>
                  <button className="ui-btn ui-btn-surface" onClick={simDualConflict}>
                    模拟双机并发让权
                  </button>
                  <button className="ui-btn ui-btn-danger" onClick={simNeighborSpam}>
                    模拟隔壁超距误发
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

            {/* Ergonomic Bottom Touch Dock (Standing Presenter Easy Reach Zone) */}
            <footer className="bottom-dock">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <button
                  className={`ui-btn ${showSimulator ? 'ui-btn-tonal' : 'ui-btn-surface'}`}
                  onClick={() => setShowSimulator((v) => !v)}
                >
                  <FlaskIcon />
                  {showSimulator ? '隐藏演示模拟器与日志' : '展开演示模拟器与日志'}
                </button>
                <span style={{ fontSize: 13.5, color: 'var(--ui-supporting)' }}>
                  支持拖入本机/U盘文件 · 无人操作 {autoPurgeMins} 分钟自动清理
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button className="ui-btn ui-btn-tonal" onClick={() => setCollapsedDock(true)}>
                  <CollapseIcon />
                  收起为角落悬浮窗
                </button>
              </div>
            </footer>
          </div>
        </>
      )}

      {/* Global Drag & Drop Overlay */}
      {dragHovering && (
        <div className="dropzone-overlay">
          <div className="dropzone-box">
            <UploadIcon size={40} />
            <div className="dropzone-title">松手即加入本次会议文件栏</div>
            <div className="dropzone-sub">加入后可全屏批注演示，或通过 AirDrop / 小米互传离线发给参会者手机</div>
          </div>
        </div>
      )}

      {/* Safe Approval Dialog (Works seamlessly from any view) */}
      {currentApproval && (
        <div className="scrim" role="dialog" aria-modal="true">
          <div className="dialog-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span className={`ui-chip ${currentApproval.protocol === 'air-drop' ? 'ui-chip-primary' : 'ui-chip-warn'}`}>
                {currentApproval.protocol === 'air-drop' ? 'Apple AirDrop 离线直连' : '小米互传 MTA v1 离线直连'}
              </span>
              <span className="ui-chip">蓝牙信号 {currentApproval.rssiDbm ?? '--'} dBm</span>
            </div>

            <div>
              <div className="dialog-title">{currentApproval.peerName} 请求发送文件</div>
              <div style={{ fontSize: 17, color: 'var(--ui-supporting)', marginTop: 10, fontVariantNumeric: 'tabular-nums' }}>
                {currentApproval.fileNames.join(' · ')}（{formatBytes(currentApproval.totalBytes)}）
              </div>
            </div>

            <div className="privacy-banner">
              <ShieldIcon size={19} />
              隐私保护：确认接收前不渲染原图缩略图，防止会议室大屏误展示私人内容。
            </div>

            <div className="dialog-actions">
              <button className="ui-btn ui-btn-xl ui-btn-surface" onClick={() => handleReject(currentApproval)}>
                拒绝
              </button>
              <button className="ui-btn ui-btn-xl ui-btn-tonal" onClick={() => handleApprove(currentApproval, false)}>
                仅接收保存
              </button>
              <button className="ui-btn ui-btn-xl ui-btn-filled" onClick={() => handleApprove(currentApproval, true)}>
                <PlayIcon />
                接收并全屏演示
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Silent Visual Receive Success Animation Toast */}
      {receiveToast && (
        <div key={receiveToast.id} className="receive-toast" role="status" aria-live="polite">
          <div className="receive-toast-badge" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
              <circle className="receive-check-circle" cx="14" cy="14" r="11.5" stroke="currentColor" strokeWidth="2.2" />
              <path
                className="receive-check-mark"
                d="M9 14.5L12.6 18L19.4 10.6"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="receive-toast-title">{receiveToast.title}</div>
            <div className="receive-toast-detail">{receiveToast.detail}</div>
          </div>
          {receiveToast.targetFileId && (
            <button
              className="ui-btn ui-btn-filled ui-btn-compact"
              style={{ minHeight: 40, padding: '0 14px', fontSize: 13.5 }}
              onClick={() => {
                setPresentingFileId(receiveToast.targetFileId ?? null);
                setReceiveToast(null);
              }}
            >
              <PlayIcon size={13} />
              立即演示
            </button>
          )}
          <button
            className="remove-icon-btn"
            style={{ width: 34, height: 34 }}
            onClick={() => setReceiveToast(null)}
            aria-label="关闭接收成功提示"
          >
            <CloseIcon size={14} />
          </button>
          <div className="receive-toast-bar" />
        </div>
      )}

      {/* Apple Intelligence 3-Stage Luminous Perimeter Progress & Particle Convergence Overlay */}
      <TransferGlowOverlay
        stage={glowStage}
        progress={transferProgress}
        senderName={glowMeta.senderName}
        fileNames={glowMeta.fileNames}
        fileCategory={glowMeta.fileCategory}
        protocol={glowMeta.protocol}
        onConvergenceDone={handleConvergenceDone}
      />

      {/* Stage 3: Native Top-Layer Arrival Action Dialog (Open File / Reveal in Folder) */}
      <ReceivedActionDialog
        files={receivedActionFiles}
        onOpenFile={handleOpenNative}
        onOpenFolder={handleOpenFolder}
        onPresentInApp={(file) => setPresentingFileId(file.id)}
        onClose={() => setReceivedActionFiles([])}
      />

      {/* Lazy-loaded Secondary Overlays (Zero cold-start overhead when idle) */}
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
