// SPDX-License-Identifier: GPL-2.0-only
import { useCallback, useMemo, useRef, useState } from 'react';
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

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

const PHASE_COPY: Record<NicPhase, { title: string; sub: string; dot: string }> = {
  'idle-windows-owned': {
    title: '单网卡待命 · Windows 原厂驱动持有',
    sub: '小米互传 (MTA v1) 零延迟秒连 · 收到苹果 BLE 广播时自动瞬时借卡切入 AWDL',
    dot: '',
  },
  'acquiring-air-drop': {
    title: '正在接管网卡 · 切换至 Apple AirDrop (AWDL)',
    sub: '已暂停 MTA v1 新建连接，等待 NekoDropService 拉起用户态无线电...',
    dot: 'airdrop',
  },
  'active-air-drop': {
    title: 'Apple AirDrop 离线直传中 (AWDL 5GHz)',
    sub: '无需路由器 · 传完后 5 秒内自动归还网卡给 Windows 原厂驱动',
    dot: 'airdrop',
  },
  'active-mta-v1': {
    title: '小米互传 (MTA v1) 离线直传中 (Wi-Fi Direct)',
    sub: '直连手机临时 DIRECT-* 热点 · 无需路由器、无需登录小米账号',
    dot: 'busy',
  },
  'releasing-to-windows': {
    title: 'AirDrop 完成 · 正在快速归还网卡给 Windows',
    sub: '已发送 transfer-done，归还完成后将自动续跑排队任务',
    dot: 'busy',
  },
};

export default function App() {
  const [boardName, setBoardName] = useState('3楼 · 创新大会议室');
  const [collapsedOrb, setCollapsedOrb] = useState(false);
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
  const [logs, setLogs] = useState<CoordinatorLog[]>([
    {
      id: 'init-1',
      time: nowTimeLabel(),
      level: 'success',
      text: 'MeepSend 单网卡协调器已就绪：已强制 NekoDropService 为 On-Demand + QuickRelease 模式。',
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
              pushLog('success', `Meep! 已安全接收来自 ${req.peerName} 的 ${req.fileNames.join(', ')}`);
              if (autoPresent && newFiles[0]) {
                setPresentingFile(newFiles[0]);
              }
            } else {
              pushLog('success', `已回传至 ${req.peerName} (${req.fileNames.join(', ')})`);
            }

            if (req.protocol === 'air-drop') {
              const nextIsAirDrop = queueRef.current[0]?.protocol === 'air-drop';
              if (nextIsAirDrop) {
                pushLog('info', '下一任务同为 AirDrop，复用热态 AWDL 无线电无需还卡');
                runNextFromQueue();
              } else {
                updatePhase('releasing-to-windows');
                pushLog('info', '发送 transfer-done，正在快速归还内置无线网卡给 Windows 原厂驱动...');
                window.setTimeout(() => {
                  pushLog('success', '网卡已归还 Windows（radio=off），解除 MTA v1 radio_yield');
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
        pushLog('info', '已向 nekodrop-mtav1 发送 radio_yield=true，唤醒 NekoDropService 接管网卡...');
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
          `单网卡正忙 (${phaseRef.current})，已将 [${req.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'}] ${req.peerName} 排入队列 #${queueRef.current.length}`,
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
      pushLog('info', `收到来件待大屏确认：${req.peerName} (${req.rssiDbm ?? '--'} dBm)`);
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
    pushLog('info', '模拟双手机同时到达：小米与苹果自动触发单网卡让权队列');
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

  if (collapsedOrb) {
    return (
      <div className="orb-screen">
        <button className="floating-orb" onClick={() => setCollapsedOrb(false)} title="展开 MeepSend 会议室大屏面板">
          <img src="/meepsend-icon.svg" alt="MeepSend" />
          <div style={{ textAlign: 'left' }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>MeepSend · {boardName}</div>
            <div style={{ fontSize: 13, color: '#94a3b8' }}>
              {doNotDisturb ? '已暂停接收 (免打扰)' : `免联网待命中 · 已有 ${files.length} 个会议文件`}
            </div>
          </div>
        </button>
      </div>
    );
  }

  return (
    <div className="kiosk-shell">
      <header className="top-bar">
        <div className="brand-group">
          <img className="brand-logo" src="/meepsend-icon.svg" alt="MeepSend Woodcock Logo" />
          <div>
            <input
              className="board-name-input"
              value={boardName}
              onChange={(e) => {
                setBoardName(e.target.value);
                void invokeDesktop('set_board_name', { name: e.target.value });
              }}
              aria-label="会议室大屏名称"
            />
            <div className="brand-sub">
              <span className="pill offline">零联网离线直连</span>
              <span className="pill apple">Apple AirDrop (AWDL)</span>
              <span className="pill xiaomi">小米互传 / 互传联盟 (MTA v1)</span>
            </div>
          </div>
        </div>

        <div className="top-actions">
          <button
            className={`btn ${doNotDisturb ? 'btn-dnd-active' : ''}`}
            onClick={() =>
              setDoNotDisturb((v) => {
                const next = !v;
                void invokeDesktop('set_dnd', { enabled: next });
                return next;
              })
            }
          >
            {doNotDisturb ? '已开启免打扰' : '正常接收中'}
          </button>
          <button className="btn" onClick={() => setChirpEnabled((v) => !v)}>
            {chirpEnabled ? 'Meep! 提示音：开' : 'Meep! 提示音：关'}
          </button>
          <button className="btn" onClick={() => setCollapsedOrb(true)}>
            收起为大屏悬浮球
          </button>
        </div>
      </header>

      <section className="nic-strip">
        <div className="nic-left">
          <span className={`status-dot ${phaseInfo.dot}`} />
          <div>
            <div className="nic-title">{phaseInfo.title}</div>
            <div className="nic-sub">{phaseInfo.sub}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          {activeTransfer && (
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>
                {activeTransfer.peerName} · {transferProgress}%
              </div>
              <div className="progress-bar">
                <div className="progress-fill" style={{ width: `${transferProgress}%` }} />
              </div>
            </div>
          )}
          {pendingQueue.length > 0 && (
            <span className="pill xiaomi">单卡排队等待：{pendingQueue.length} 项</span>
          )}
        </div>
      </section>

      <main className="main-grid">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">本次会议文件栏 ({files.length})</h2>
            <button className="btn btn-danger" onClick={handlePurgeSession} disabled={files.length === 0}>
              结束会议 · 一键阅后即焚
            </button>
          </div>

          {files.length === 0 ? (
            <div className="empty-state">
              <h3>手机直接传到大屏，无需连公司 Wi-Fi、无需装 App</h3>
              <p>
                iPhone / Mac 打开「隔空投送」选 <strong>{boardName}</strong>；
                <br />
                小米 / Redmi / vivo / 荣耀 打开系统「互传」选 <strong>{boardName}</strong>。
              </p>
            </div>
          ) : (
            <div className="file-list">
              {files.map((file) => (
                <article key={file.id} className="file-card">
                  <div className="file-info">
                    <div className={`file-badge ${file.category}`}>
                      {file.category === 'presentation'
                        ? 'PPT'
                        : file.category === 'image'
                          ? 'IMG'
                          : file.category === 'video'
                            ? 'VID'
                            : 'DOC'}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="file-name">{file.name}</div>
                      <div className="file-meta">
                        来自 {file.senderName} · {file.protocol === 'air-drop' ? 'AirDrop' : '小米 MTA v1'} ·{' '}
                        {formatBytes(file.sizeBytes)}
                      </div>
                    </div>
                  </div>
                  <div className="file-actions">
                    <button className="btn btn-primary" onClick={() => handlePresentFile(file)}>
                      全屏演示
                    </button>
                    <button
                      className="btn"
                      onClick={() => handleSendBack(file, file.protocol)}
                      title="将该文件反向离线回传至参会者手机"
                    >
                      发回手机
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">会议室防误发围栏 (BLE RSSI)</h2>
              <span className="pill">已拦截隔壁：{blockedCount} 次</span>
            </div>
            <div className="rssi-grid">
              {(Object.keys(RSSI_THRESHOLDS) as RssiPreset[]).map((key) => {
                const item = RSSI_THRESHOLDS[key];
                return (
                  <button
                    key={key}
                    className={`rssi-card ${rssiPreset === key ? 'active' : ''}`}
                    onClick={() => {
                      setRssiPreset(key);
                      void invokeDesktop('set_rssi_preset', { preset: key });
                      pushLog('info', `BLE 距离围栏切换为：${item.label}`);
                    }}
                  >
                    <div className="rssi-card-title">{item.label}</div>
                    <div className="rssi-card-desc">{item.desc}</div>
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14, color: '#94a3b8' }}>
              <span>无人操作自动清理临时会话</span>
              <select
                value={autoPurgeMins}
                onChange={(e) => setAutoPurgeMins(Number(e.target.value))}
                style={{
                  background: '#1e293b',
                  color: '#f8fafc',
                  border: '1px solid rgba(148,163,184,0.3)',
                  borderRadius: 8,
                  padding: '6px 10px',
                  fontSize: 14,
                }}
              >
                <option value={30}>30 分钟后自动粉碎</option>
                <option value={60}>60 分钟后自动粉碎</option>
                <option value={120}>120 分钟后自动粉碎</option>
              </select>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">交互模拟器 & 调度日志</h2>
              <span className="pill offline">Preview Mode</span>
            </div>
            <div className="sim-grid">
              <button className="btn" onClick={simApple}>
                模拟 iPhone 传 PPT
              </button>
              <button className="btn" onClick={simXiaomi}>
                模拟小米传 PDF/图
              </button>
              <button className="btn btn-amber" onClick={simDualConflict}>
                模拟双机并发让权
              </button>
              <button className="btn btn-danger" onClick={simNeighborSpam}>
                模拟隔壁误发 (-79dBm)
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
        </aside>
      </main>

      {currentApproval && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className={`pill ${currentApproval.protocol === 'air-drop' ? 'apple' : 'xiaomi'}`}>
                {currentApproval.protocol === 'air-drop' ? 'Apple AirDrop 离线直连' : '小米互传 MTA v1 离线直连'}
              </span>
              <span className="pill">蓝牙信号 {currentApproval.rssiDbm ?? '--'} dBm (本会议室内)</span>
            </div>
            <div>
              <div style={{ fontSize: 28, fontWeight: 800 }}>{currentApproval.peerName} 请求发送文件</div>
              <div style={{ fontSize: 18, color: '#cbd5e1', marginTop: 10 }}>
                {currentApproval.fileNames.join(' · ')} ({formatBytes(currentApproval.totalBytes)})
              </div>
            </div>
            <div className="privacy-banner">
              隐私防社死保护：为避免大屏误展示私人内容，确认接收前不渲染原始图片缩略图。
            </div>
            <div className="modal-actions">
              <button className="btn btn-danger" onClick={() => handleReject(currentApproval)}>
                拒绝
              </button>
              <button className="btn" onClick={() => handleApprove(currentApproval, false)}>
                仅接收保存
              </button>
              <button className="btn btn-primary" onClick={() => handleApprove(currentApproval, true)}>
                接收并全屏演示
              </button>
            </div>
          </div>
        </div>
      )}

      {presentingFile && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card" style={{ width: 'min(920px, 100%)', textAlign: 'center' }}>
            <span className="pill offline" style={{ alignSelf: 'center' }}>
              Windows 大屏全屏演示模式（在真机中将直接调用 PowerPoint / 演示器全屏打开）
            </span>
            <h2 style={{ fontSize: 34, margin: '8px 0' }}>{presentingFile.name}</h2>
            <p style={{ color: '#94a3b8', fontSize: 16 }}>
              发送者：{presentingFile.senderName} · 本地安全会话路径：{presentingFile.localPath}
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 14, marginTop: 12 }}>
              <button className="btn btn-primary" onClick={() => setPresentingFile(null)}>
                退出演示回到文件栏
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
