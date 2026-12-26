// SPDX-License-Identifier: GPL-2.0-only
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckIcon,
  CollapseIcon,
  MeepBadge,
  MoonIcon,
  PlayIcon,
  RadioIcon,
  SendIcon,
  ShieldIcon,
  SunIcon,
  TrashIcon,
} from './components/MeepMark';
import { invokeDesktop, isTauriRuntime } from './lib/bridge';
import { playMeepChirp } from './lib/chirp';
import {
  BoardFile,
  CoordinatorLog,
  NicPhase,
  Protocol,
  RSSI_THRESHOLDS,
  RssiPreset,
  TransferRequest,
  categoryOf,
  formatBytes,
} from './lib/types';

interface RuntimeDiagnostics {
  platform: string;
  engineDetected: boolean;
  enginePath: string | null;
  servicePipeReachable: boolean;
  workersRunning: boolean;
}

type MaterialSeed = 'google-blue' | 'material-purple' | 'sage-green' | 'terracotta';
type ColorMode = 'light' | 'dark';

const MATERIAL_SEEDS: { id: MaterialSeed; label: string; hex: string }[] = [
  { id: 'google-blue', label: 'Google 蓝', hex: '#0B57D0' },
  { id: 'material-purple', label: 'Material 紫', hex: '#6750A4' },
  { id: 'sage-green', label: '鼠尾草绿', hex: '#146C2E' },
  { id: 'terracotta', label: '陶土橙', hex: '#984716' },
];

const RSSI_SHORT_LABEL: Record<RssiPreset, string> = {
  'strict-room': '严防串房',
  'standard-room': '标准室',
  'open-hall': '大会堂',
  disabled: '关闭',
};

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

const PHASE_COPY: Record<NicPhase, { title: string; sub: string; busy: boolean }> = {
  'idle-windows-owned': {
    title: '单网卡就绪 · Windows 原厂驱动待命',
    sub: '小米互传 (MTA v1) 零延迟秒连 · 收到苹果 BLE 广播时自动瞬时切入 AirDrop',
    busy: false,
  },
  'acquiring-air-drop': {
    title: '正在切换通道 · 唤醒 Apple AirDrop',
    sub: '已暂停 MTA v1 新连接，等待 NekoDropService 接管无线网卡...',
    busy: true,
  },
  'active-air-drop': {
    title: 'Apple AirDrop 离线直传中',
    sub: '无需路由器 · 传输完成后 5 秒内自动归还 Windows 原厂驱动',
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
  const [seed, setSeed] = useState<MaterialSeed>('google-blue');
  const [colorMode, setColorMode] = useState<ColorMode>('light');

  const [boardName, setBoardName] = useState('3楼 · 创新大会议室');
  const [collapsedFab, setCollapsedFab] = useState(false);
  const [doNotDisturb, setDoNotDisturb] = useState(false);
  const [chirpEnabled, setChirpEnabled] = useState(true);
  const [rssiPreset, setRssiPreset] = useState<RssiPreset>('standard-room');
  const [blockedCount, setBlockedCount] = useState(0);
  const [autoPurgeMins, setAutoPurgeMins] = useState(60);

  const [nicPhase, setNicPhase] = useState<NicPhase>('idle-windows-owned');
  const [activeTransfer, setActiveTransfer] = useState<TransferRequest | null>(null);
  const [transferProgress, setTransferProgress] = useState(0);
  const [pendingQueue, setPendingQueue] = useState<TransferRequest[]>([]);
  const [awaitingApproval, setAwaitingApproval] = useState<TransferRequest[]>([]);
  const [files, setFiles] = useState<BoardFile[]>([]);
  const [presentingFile, setPresentingFile] = useState<BoardFile | null>(null);
  const [runtimeDiag, setRuntimeDiag] = useState<RuntimeDiagnostics | null>(null);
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
  const startExecutionRef = useRef<(req: TransferRequest, autoPresent: boolean) => void>(() => {});

  const pushLog = useCallback((level: CoordinatorLog['level'], text: string) => {
    setLogs((prev) => [
      { id: `${Date.now()}-${Math.random().toString(16).slice(2, 6)}`, time: nowTimeLabel(), level, text },
      ...prev.slice(0, 39),
    ]);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    void invokeDesktop<RuntimeDiagnostics>('get_runtime_diagnostics').then((diag) => {
      if (!diag) return;
      setRuntimeDiag(diag);
      if (diag.engineDetected && diag.servicePipeReachable) {
        pushLog('success', `已检测到 Windows 底层引擎：${diag.enginePath ?? 'nekodrop-engine.exe'}`);
      } else if (!diag.engineDetected) {
        pushLog('warn', '未检测到 nekodrop-engine.exe：请运行安装目录下 scripts\\fetch-nekodrop-engine.ps1 获取底层引擎。');
      }
    });
  }, [pushLog]);

  const updatePhase = useCallback((next: NicPhase) => {
    phaseRef.current = next;
    setNicPhase(next);
  }, []);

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
      setTransferProgress(8);

      const beginTransferPhase = () => {
        updatePhase(req.protocol === 'air-drop' ? 'active-air-drop' : 'active-mta-v1');
        pushLog(
          'info',
          `开始传输 [${req.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'}] ${req.peerName}: ${req.fileNames.join(', ')}`,
        );

        let pct = 15;
        const timer = window.setInterval(() => {
          pct += 22;
          if (pct >= 100) {
            window.clearInterval(timer);
            setTransferProgress(100);

            if (req.direction === 'inbound') {
              const newFiles: BoardFile[] = req.fileNames.map((name, idx) => ({
                id: `${req.id}-${idx}`,
                name,
                localPath: `%LOCALAPPDATA%\\MeepSend\\sessions\\active\\${name}`,
                sizeBytes: Math.round(req.totalBytes / req.fileNames.length),
                category: categoryOf(name),
                senderName: req.peerName,
                protocol: req.protocol,
                receivedAtMs: Date.now(),
              }));
              setFiles((prev) => [...newFiles, ...prev]);
              if (chirpEnabled) playMeepChirp();
              pushLog('success', `已安全接收来自 ${req.peerName} 的 ${req.fileNames.join(', ')}`);
              if (autoPresent && newFiles[0]) {
                setPresentingFile(newFiles[0]);
              }
            } else {
              pushLog('success', `已回传至 ${req.peerName} (${req.fileNames.join(', ')})`);
            }

            if (req.protocol === 'air-drop') {
              const nextIsAirDrop = queueRef.current[0]?.protocol === 'air-drop';
              if (nextIsAirDrop) {
                pushLog('info', '下一任务同为 AirDrop，复用热态无线电无需还卡');
                runNextFromQueue();
              } else {
                updatePhase('releasing-to-windows');
                pushLog('info', '发送 transfer-done，正在归还内置无线网卡给 Windows 原厂驱动...');
                window.setTimeout(() => {
                  pushLog('success', '网卡已归还 Windows（radio=off），解除 MTA v1 让权');
                  runNextFromQueue();
                }, 900);
              }
            } else {
              runNextFromQueue();
            }
          } else {
            setTransferProgress(pct);
          }
        }, 320);
      };

      if (req.protocol === 'air-drop' && phaseRef.current !== 'active-air-drop') {
        updatePhase('acquiring-air-drop');
        pushLog('info', '已通知 nekodrop-mtav1 radio_yield=true，唤醒 NekoDropService 接管网卡...');
        window.setTimeout(beginTransferPhase, 850);
      } else {
        beginTransferPhase();
      }
    },
    [chirpEnabled, pushLog, runNextFromQueue, updatePhase],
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
        return;
      }
      const threshold = RSSI_THRESHOLDS[rssiPreset].dbm;
      if (rssiPreset !== 'disabled' && req.rssiDbm !== null && req.rssiDbm < threshold) {
        setBlockedCount((c) => c + 1);
        pushLog(
          'warn',
          `RSSI 围栏拦截隔壁设备 ${req.peerName} (${req.rssiDbm} dBm < 阈值 ${threshold} dBm)`,
        );
        return;
      }
      setAwaitingApproval((prev) => [...prev, req]);
      pushLog('info', `收到来件待确认：${req.peerName} (${req.rssiDbm ?? '--'} dBm)`);
    },
    [doNotDisturb, pushLog, rssiPreset],
  );

  const handleApprove = (req: TransferRequest, autoPresent: boolean) => {
    setAwaitingApproval((prev) => prev.filter((item) => item.id !== req.id));
    void invokeDesktop('approve_transfer', { transferId: req.id });
    enqueueOrRun(req, autoPresent);
  };

  const handleReject = (req: TransferRequest) => {
    setAwaitingApproval((prev) => prev.filter((item) => item.id !== req.id));
    void invokeDesktop('reject_transfer', { transferId: req.id });
    pushLog('warn', `已在会议大屏拒绝来自 ${req.peerName} 的文件`);
  };

  const handlePurgeSession = () => {
    const count = files.length;
    setPresentingFile(null);
    setFiles([]);
    void invokeDesktop('purge_session');
    pushLog('success', `散会一键阅后即焚完成：已彻底清空 ${count} 个临时文件并轮换新会话目录。`);
  };

  const handlePresentFile = (file: BoardFile) => {
    if (isTauriRuntime()) {
      void invokeDesktop('open_file_native', { localPath: file.localPath });
    }
    setPresentingFile(file);
  };

  const handleSendBack = (file: BoardFile, protocol: Protocol) => {
    const req: TransferRequest = {
      id: `out-${Date.now()}`,
      protocol,
      direction: 'outbound',
      peerId: 'speaker-phone',
      peerName: protocol === 'air-drop' ? '会议参会者 iPhone' : '会议参会者 小米 17 Pro',
      peerBrand: protocol === 'air-drop' ? 'Apple' : 'Xiaomi',
      rssiDbm: null,
      fileNames: [file.name],
      totalBytes: file.sizeBytes,
      createdAtMs: Date.now(),
    };
    enqueueOrRun(req, false);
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

  const currentApproval = awaitingApproval[0] ?? null;
  const phaseInfo = useMemo(() => PHASE_COPY[nicPhase], [nicPhase]);

  if (collapsedFab) {
    return (
      <div className="m3-fab-screen" data-seed={seed} data-mode={colorMode}>
        <button className="m3-extended-fab" onClick={() => setCollapsedFab(false)} title="展开 MeepSend 大屏面板">
          <MeepBadge size={44} />
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{boardName}</div>
            <div style={{ fontSize: 12.5, opacity: 0.8 }}>
              {doNotDisturb ? '已开启免打扰' : `离线待命中 · 已有 ${files.length} 个会议文件`}
            </div>
          </div>
        </button>
      </div>
    );
  }

  return (
    <div className="m3-page" data-seed={seed} data-mode={colorMode}>
      <div className="m3-shell">
        {/* Pixel Native Top App Bar (Flat, Zero Glass) */}
        <header className="m3-topbar">
          <div className="m3-brand-row">
            <MeepBadge size={54} />
            <div style={{ minWidth: 0 }}>
              <input
                className="m3-board-input"
                value={boardName}
                onChange={(e) => {
                  setBoardName(e.target.value);
                  void invokeDesktop('set_board_name', { name: e.target.value });
                }}
                aria-label="会议室大屏名称"
              />
              <div className="m3-subtitle">
                <span className="m3-chip m3-chip-primary">免联网直连</span>
                <span className="m3-chip m3-chip-secondary">Apple AirDrop</span>
                <span className="m3-chip">小米互传 · MTA v1</span>
                {runtimeDiag && (
                  <span className={`m3-chip ${runtimeDiag.engineDetected ? 'm3-chip-primary' : 'm3-chip-warn'}`}>
                    {runtimeDiag.engineDetected ? '引擎已就绪' : '待安装底层引擎'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="m3-topbar-actions">
            <div className="m3-seed-bar" role="group" aria-label="Material 主题色">
              {MATERIAL_SEEDS.map((s) => (
                <button
                  key={s.id}
                  className={`m3-seed-dot ${seed === s.id ? 'active' : ''}`}
                  style={{ backgroundColor: s.hex }}
                  title={s.label}
                  aria-label={s.label}
                  onClick={() => setSeed(s.id)}
                >
                  {seed === s.id && <CheckIcon size={12} />}
                </button>
              ))}
            </div>

            <button
              className="m3-icon-btn"
              onClick={() => setColorMode((m) => (m === 'light' ? 'dark' : 'light'))}
              title={colorMode === 'light' ? '切换深色外观' : '切换浅色外观'}
              aria-label="切换浅色或深色外观"
            >
              {colorMode === 'light' ? <MoonIcon /> : <SunIcon />}
            </button>

            <button className="m3-btn m3-btn-tonal" onClick={() => setCollapsedFab(true)}>
              <CollapseIcon />
              收起悬浮窗
            </button>
          </div>
        </header>

        {/* Single-NIC Live Status Banner */}
        <section className="m3-status-card">
          <div className="m3-status-left">
            <div className={`m3-status-icon ${phaseInfo.busy ? 'busy' : ''}`}>
              <RadioIcon size={22} />
            </div>
            <div>
              <div className="m3-status-title">{phaseInfo.title}</div>
              <div className="m3-status-sub">{phaseInfo.sub}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            {activeTransfer && (
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 13.5, fontWeight: 700, marginBottom: 6 }}>
                  {activeTransfer.peerName} · {transferProgress}%
                </div>
                <div className="m3-linear-track">
                  <div className="m3-linear-fill" style={{ width: `${transferProgress}%` }} />
                </div>
              </div>
            )}
            {pendingQueue.length > 0 && (
              <span className="m3-chip m3-chip-warn">单卡排队中：{pendingQueue.length} 项</span>
            )}
          </div>
        </section>

        {/* Main 2-Column Content */}
        <main className="m3-grid">
          {/* Left: Meeting File Stack (Android 16 M3 Expressive 3px Segmented Stack) */}
          <section className="m3-section">
            <div className="m3-section-header">
              <h2 className="m3-section-title">本次会议文件（{files.length}）</h2>
              <button
                className="m3-btn m3-btn-danger"
                onClick={handlePurgeSession}
                disabled={files.length === 0}
              >
                <TrashIcon />
                结束会议 · 一键阅后即焚
              </button>
            </div>

            {files.length === 0 ? (
              <div className="m3-empty">
                <MeepBadge size={56} />
                <h3>无需连 Wi-Fi，手机直接传上大屏</h3>
                <p>
                  苹果设备打开「隔空投送」选择 <strong>{boardName}</strong>；
                  <br />
                  小米 / 红米 / vivo / 荣耀 打开系统「互传」选择 <strong>{boardName}</strong>。
                </p>
              </div>
            ) : (
              <div className="m3-seg-stack">
                {files.map((file) => (
                  <article key={file.id} className="m3-seg-item">
                    <div className="m3-file-left">
                      <div className={`m3-file-avatar ${file.category}`}>
                        {file.category === 'presentation'
                          ? 'PPT'
                          : file.category === 'image'
                            ? 'IMG'
                            : file.category === 'video'
                              ? 'VID'
                              : 'DOC'}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="m3-file-name">{file.name}</div>
                        <div className="m3-file-meta">
                          {file.senderName} · {file.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'} ·{' '}
                          {formatBytes(file.sizeBytes)}
                        </div>
                      </div>
                    </div>
                    <div className="m3-file-actions">
                      <button className="m3-btn m3-btn-filled" onClick={() => handlePresentFile(file)}>
                        <PlayIcon />
                        全屏演示
                      </button>
                      <button
                        className="m3-btn m3-btn-tonal"
                        onClick={() => handleSendBack(file, file.protocol)}
                        title="反向离线回传至参会者手机"
                      >
                        <SendIcon />
                        发回手机
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Right: Guardrails & Simulator */}
          <aside className="m3-section">
            <div className="m3-section-header">
              <h2 className="m3-section-title">会议室安全与围栏</h2>
              <span className="m3-chip">已拦截隔壁：{blockedCount} 次</span>
            </div>

            <div className="m3-card">
              {/* Authentic M3 Switches */}
              <div className="m3-switch-row">
                <div>
                  <div className="m3-switch-label">会议免打扰</div>
                  <div className="m3-switch-desc">开启后静默暂停接收所有外部来件</div>
                </div>
                <button
                  role="switch"
                  aria-checked={doNotDisturb}
                  className={`m3-switch ${doNotDisturb ? 'on' : ''}`}
                  onClick={() =>
                    setDoNotDisturb((v) => {
                      const next = !v;
                      void invokeDesktop('set_dnd', { enabled: next });
                      return next;
                    })
                  }
                >
                  <span className="m3-switch-thumb">{doNotDisturb && <CheckIcon size={12} />}</span>
                </button>
              </div>

              <div className="m3-switch-row">
                <div>
                  <div className="m3-switch-label">收件提示音</div>
                  <div className="m3-switch-desc">文件接收完成时播放轻柔提示音</div>
                </div>
                <button
                  role="switch"
                  aria-checked={chirpEnabled}
                  className={`m3-switch ${chirpEnabled ? 'on' : ''}`}
                  onClick={() => setChirpEnabled((v) => !v)}
                >
                  <span className="m3-switch-thumb">{chirpEnabled && <CheckIcon size={12} />}</span>
                </button>
              </div>

              {/* Authentic M3 Connected Segmented Control for RSSI Fence */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span className="m3-switch-label">BLE 距离围栏</span>
                  <span style={{ fontSize: 12.5, color: 'var(--m3-supporting)' }}>
                    {RSSI_THRESHOLDS[rssiPreset].desc}
                  </span>
                </div>
                <div className="m3-segmented" role="radiogroup" aria-label="BLE 距离围栏">
                  {(Object.keys(RSSI_THRESHOLDS) as RssiPreset[]).map((key) => {
                    const active = rssiPreset === key;
                    return (
                      <button
                        key={key}
                        role="radio"
                        aria-checked={active}
                        className={`m3-seg-btn ${active ? 'active' : ''}`}
                        onClick={() => {
                          setRssiPreset(key);
                          void invokeDesktop('set_rssi_preset', { preset: key });
                          pushLog('info', `BLE 距离围栏切换为：${RSSI_THRESHOLDS[key].label}`);
                        }}
                      >
                        {active && <CheckIcon size={12} />}
                        {RSSI_SHORT_LABEL[key]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="m3-switch-row">
                <div>
                  <div className="m3-switch-label">无人操作自动清空</div>
                  <div className="m3-switch-desc">防止下一场会议看到上一场临时资料</div>
                </div>
                <select
                  className="m3-select"
                  value={autoPurgeMins}
                  onChange={(e) => setAutoPurgeMins(Number(e.target.value))}
                >
                  <option value={30}>30 分钟</option>
                  <option value={60}>60 分钟</option>
                  <option value={120}>120 分钟</option>
                </select>
              </div>
            </div>

            <div className="m3-section-header" style={{ marginTop: 4 }}>
              <h2 className="m3-section-title">交互模拟器与调度日志</h2>
              <span className="m3-chip m3-chip-secondary">Preview</span>
            </div>

            <div className="m3-card">
              <div className="m3-sim-grid">
                <button className="m3-btn m3-btn-tonal" onClick={simApple}>
                  模拟 iPhone 传 PPT
                </button>
                <button className="m3-btn m3-btn-tonal" onClick={simXiaomi}>
                  模拟小米传 PDF/图
                </button>
                <button className="m3-btn m3-btn-secondary" onClick={simDualConflict}>
                  模拟双机并发让权
                </button>
                <button className="m3-btn m3-btn-danger" onClick={simNeighborSpam}>
                  模拟隔壁误发 (-79dBm)
                </button>
              </div>
              <div className="m3-log-box" aria-live="polite">
                {logs.map((entry) => (
                  <div key={entry.id} className={`m3-log-row ${entry.level}`}>
                    [{entry.time}] {entry.text}
                  </div>
                ))}
              </div>
            </div>
          </aside>
        </main>
      </div>

      {/* Material 3 Safe Approval Dialog (28px corners, zero blur) */}
      {currentApproval && (
        <div className="m3-scrim" role="dialog" aria-modal="true">
          <div className="m3-dialog">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <span className={`m3-chip ${currentApproval.protocol === 'air-drop' ? 'm3-chip-primary' : 'm3-chip-warn'}`}>
                {currentApproval.protocol === 'air-drop' ? 'Apple AirDrop 离线直连' : '小米互传 MTA v1 离线直连'}
              </span>
              <span className="m3-chip">信号 {currentApproval.rssiDbm ?? '--'} dBm</span>
            </div>

            <div>
              <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--m3-text)' }}>
                {currentApproval.peerName} 请求发送文件
              </div>
              <div style={{ fontSize: 16, color: 'var(--m3-supporting)', marginTop: 8 }}>
                {currentApproval.fileNames.join(' · ')}（{formatBytes(currentApproval.totalBytes)}）
              </div>
            </div>

            <div className="m3-privacy-box">
              <ShieldIcon size={18} />
              隐私保护：确认接收前不显示原图预览，避免误展示私人内容。
            </div>

            <div className="m3-dialog-actions">
              <button className="m3-btn m3-btn-lg m3-btn-outlined" onClick={() => handleReject(currentApproval)}>
                拒绝
              </button>
              <button className="m3-btn m3-btn-lg m3-btn-tonal" onClick={() => handleApprove(currentApproval, false)}>
                仅接收保存
              </button>
              <button className="m3-btn m3-btn-lg m3-btn-filled" onClick={() => handleApprove(currentApproval, true)}>
                <PlayIcon />
                接收并全屏演示
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Material 3 Presentation Preview Dialog */}
      {presentingFile && (
        <div className="m3-scrim" role="dialog" aria-modal="true">
          <div className="m3-dialog" style={{ width: 'min(820px, 100%)', alignItems: 'center', textAlign: 'center' }}>
            <span className="m3-chip m3-chip-primary">全屏演示模式（真机将直接拉起系统默认演示软件）</span>
            <h2 style={{ fontSize: 30, margin: '6px 0' }}>{presentingFile.name}</h2>
            <p style={{ margin: 0, fontSize: 14.5, color: 'var(--m3-supporting)' }}>
              发送者：{presentingFile.senderName} · 本地会话路径：{presentingFile.localPath}
            </p>
            <div style={{ marginTop: 10 }}>
              <button className="m3-btn m3-btn-lg m3-btn-filled" onClick={() => setPresentingFile(null)}>
                退出演示
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
