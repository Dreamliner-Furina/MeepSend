// SPDX-License-Identifier: GPL-2.0-only
import React, { useRef } from 'react';
import { DiscoveredPeer, NicPhase } from '../lib/types';
import { FolderIcon, MeepBadge, RadioIcon, UploadIcon } from './MeepMark';

interface RadarStageProps {
  boardName: string;
  editorial: boolean;
  compact: boolean;
  nicPhase: NicPhase;
  doNotDisturb: boolean;
  looking: boolean;
  peers: DiscoveredPeer[];
  onToggleLooking: () => void;
  onSelectPeer: (peer: DiscoveredPeer) => void;
  onPickFiles: () => void;
  onOpenSessionFolder: () => void;
  onDemoAnimation: () => void;
}

const PEER_SLOTS: { left: string; top: string }[] = [
  { left: '27%', top: '24%' },
  { left: '73%', top: '26%' },
  { left: '27%', top: '76%' },
  { left: '73%', top: '74%' },
];

export const RadarStage: React.FC<RadarStageProps> = ({
  boardName,
  editorial,
  compact,
  nicPhase,
  doNotDisturb,
  looking,
  peers,
  onToggleLooking,
  onSelectPeer,
  onPickFiles,
  onOpenSessionFolder,
  onDemoAnimation,
}) => {
  const isBusy = nicPhase !== 'idle-windows-owned';
  const cardRef = useRef<HTMLElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const posRef = useRef({ x: 50, y: 36 });

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch' || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    posRef.current = {
      x: Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100),
      y: Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100),
    };
    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        if (cardRef.current) {
          cardRef.current.style.setProperty('--glass-x', `${posRef.current.x}%`);
          cardRef.current.style.setProperty('--glass-y', `${posRef.current.y}%`);
        }
      });
    }
  };

  return (
    <section
      ref={cardRef}
      onPointerMove={handlePointerMove}
      className={`radar-card lg-surface ${compact ? 'radar-compact' : ''} ${isBusy ? 'radar-busy' : ''}`}
    >
      {/* Soft pearlescent studio backdrop light so Liquid Glass cards refract cleanly on pure white */}
      <div className="radar-ambient-glow" aria-hidden="true" />

      <div className="radar-header-row">
        <div className="radar-caption">
          <span className="radar-caption-title">附近设备</span>
          {peers.length > 0 && <span className="radar-peer-count">{peers.length}</span>}
        </div>
        <button
          type="button"
          className={`lg-pill-btn ${looking ? 'active' : ''}`}
          onClick={onToggleLooking}
          title={looking ? '停止主动搜索附近苹果设备' : '搜索附近可发送的苹果设备'}
        >
          <RadioIcon size={13} />
          {looking ? '搜索中' : '扫描周边'}
        </button>
      </div>

      {/* Concentric Minimalist Radar Field */}
      <div className="radar-field">
        <div className={`radar-ring ring-3 ${looking || isBusy ? 'pulse' : ''}`} aria-hidden="true" />
        <div className={`radar-ring ring-2 ${looking || isBusy ? 'pulse' : ''}`} aria-hidden="true" />
        <div className={`radar-ring ring-1 ${looking || isBusy ? 'pulse' : ''}`} aria-hidden="true" />

        {/* Central Liquid Glass Receiver Hub */}
        <div className={`radar-core lg-surface ${isBusy ? 'busy' : ''}`}>
          <MeepBadge size={compact ? 42 : 50} editorial={editorial} />
          <div className="radar-core-label">{doNotDisturb ? '免打扰' : isBusy ? '传输中' : '本机就绪'}</div>
        </div>

        {/* Discovered Nearby Apple Devices */}
        {peers.slice(0, 4).map((peer, idx) => {
          const slot = PEER_SLOTS[idx % PEER_SLOTS.length];
          return (
            <button
              key={peer.id}
              type="button"
              className="radar-peer-bubble lg-surface"
              style={{ left: slot.left, top: slot.top }}
              onClick={() => onSelectPeer(peer)}
              title={`点击向 ${peer.name} 发送文件`}
            >
              <span className="radar-peer-dot" aria-hidden="true" />
              <span className="radar-peer-name">{peer.name}</span>
              <span className="radar-peer-sub">AirDrop</span>
            </button>
          );
        })}
      </div>

      <p className="radar-hint">
        {doNotDisturb
          ? '会议免打扰已开启 · 暂不接收新来件'
          : peers.length > 0
            ? `已发现 ${peers.length} 台附近设备 · 点气泡可离线发回文件`
            : `打开手机隔空投送或小米互传，直接发送至「${boardName}」`}
      </p>

      {/* Clean 3-Action Liquid Glass Strip (inspired by nekodrop drop bar) */}
      <div className="radar-quick-bar">
        <button type="button" className="lg-action-pill" onClick={onPickFiles}>
          <UploadIcon size={15} />
          添加文件
        </button>
        <button type="button" className="lg-action-pill" onClick={onOpenSessionFolder}>
          <FolderIcon size={15} />
          接收文件夹
        </button>
        <button
          type="button"
          className="lg-action-pill lg-action-pill-accent"
          onClick={onDemoAnimation}
          title="预览 Apple Intelligence 边缘跑马灯与粒子汇聚动效"
        >
          <span className="ai-spectrum-dot" aria-hidden="true" />
          预览动效
        </button>
      </div>
    </section>
  );
};
