// SPDX-License-Identifier: GPL-2.0-only
import React from 'react';
import { CloseIcon, MeepBadge, ShieldIcon } from './MeepMark';
import { RSSI_THRESHOLDS, RssiPreset } from '../lib/types';

interface GuestGuideDialogProps {
  boardName: string;
  editorial: boolean;
  rssiPreset: RssiPreset;
  doNotDisturb: boolean;
  onDisableDnd: () => void;
  onClose: () => void;
}

export const GuestGuideDialog: React.FC<GuestGuideDialogProps> = ({
  boardName,
  editorial,
  rssiPreset,
  doNotDisturb,
  onDisableDnd,
  onClose,
}) => {
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="会议室远距投送指引">
      <div className="dialog-card guide-board-dialog">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ui-chip ui-chip-primary">无需连 Wi-Fi · 无需装 App · 手机直传大屏</span>
            <span className="ui-chip">
              <ShieldIcon size={14} />
              接收范围：{RSSI_THRESHOLDS[rssiPreset].label}（{RSSI_THRESHOLDS[rssiPreset].desc}）
            </span>
          </div>
          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onClose} aria-label="关闭投送指引">
            <CloseIcon />
            关闭
          </button>
        </div>

        <div className="guide-hero">
          <MeepBadge size={74} editorial={editorial} />
          <div className="guide-hero-kicker">手机搜索并选择此会议室名称</div>
          <div className="guide-hero-name">{boardName}</div>
        </div>

        {doNotDisturb && (
          <div className="privacy-banner" style={{ width: '100%', justifyContent: 'space-between' }}>
            <span>当前「会议免打扰」处于开启状态，来件会被静默拒收。</span>
            <button
              className="ui-btn ui-btn-filled ui-btn-compact"
              style={{ minHeight: 40 }}
              onClick={onDisableDnd}
            >
              立即解除免打扰
            </button>
          </div>
        )}

        <div className="guide-steps-grid">
          <div className="guide-step-card">
            <div className="guide-step-badge">Apple 生态 · AirDrop</div>
            <h3 className="guide-step-title">iPhone / iPad / Mac</h3>
            <ol className="guide-step-list">
              <li>确认手机 <strong>蓝牙与 Wi-Fi 开关已打开</strong>（无需连入任何路由器）</li>
              <li>在相册 / 文件 / WPS / Keynote 中打开要演示的文档，点 <strong>「共享」</strong></li>
              <li>点 <strong>「隔空投送」</strong>，选择 <strong>{boardName}</strong> 即可秒传</li>
            </ol>
          </div>

          <div className="guide-step-card">
            <div className="guide-step-badge">互传联盟 · MTA v1</div>
            <h3 className="guide-step-title">小米 / 红米 / vivo / OPPO / 荣耀</h3>
            <ol className="guide-step-list">
              <li>下拉手机控制中心，点亮 <strong>「小米互传 / 互传」</strong> 开关</li>
              <li>选中 PPT、PDF 或图片点 <strong>「发送 / 分享」</strong></li>
              <li>在上方附近设备雷达中点击 <strong>{boardName}</strong>，大屏确认即上屏</li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
};
