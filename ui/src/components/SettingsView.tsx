// SPDX-License-Identifier: GPL-2.0-only
import React, { useState } from 'react';
import {
  ArrowLeftIcon,
  CheckIcon,
  CopyIcon,
  FolderIcon,
  MoonIcon,
  RadioIcon,
  ShieldIcon,
  SunIcon,
  VolumeIcon,
} from './MeepMark';
import { SpotlightCard } from './MotionPrimitives';
import { RSSI_THRESHOLDS, RssiPreset } from '../lib/types';

export type DesignStyle = 'liquid-glass' | 'claude' | 'google';
export type LiquidAccent = 'crystal-blue' | 'aurora-violet' | 'warm-coral';
export type ClaudeAccent = 'cosmic' | 'alpine' | 'sierra';
export type GoogleAccent = 'google-blue' | 'material-purple' | 'sage-green';
export type ColorMode = 'light' | 'dark';

export interface RuntimeDiagnostics {
  platform: string;
  engineDetected: boolean;
  enginePath: string | null;
  servicePipeReachable: boolean;
  workersRunning: boolean;
  sessionDir?: string;
}

export const LIQUID_ACCENTS: { id: LiquidAccent; label: string; desc: string; hex: string }[] = [
  { id: 'crystal-blue', label: '晶透海蓝', desc: 'Apple 原生通透蓝', hex: '#007AFF' },
  { id: 'aurora-violet', label: '极光虹紫', desc: 'Intelligence 棱镜紫', hex: '#7C5CFF' },
  { id: 'warm-coral', label: '暖陶光晕', desc: '温润品牌红陶色', hex: '#C96442' },
];

export const CLAUDE_ACCENTS: { id: ClaudeAccent; label: string; desc: string; hex: string }[] = [
  { id: 'cosmic', label: 'Cosmic', desc: '经典暖陶土橙', hex: '#C96442' },
  { id: 'alpine', label: 'Alpine', desc: '沉静松林绿', hex: '#3E6B4E' },
  { id: 'sierra', label: 'Sierra', desc: '温润山岚蓝', hex: '#4A7396' },
];

export const GOOGLE_ACCENTS: { id: GoogleAccent; label: string; desc: string; hex: string }[] = [
  { id: 'google-blue', label: 'Google 蓝', desc: '经典 Pixel 蓝', hex: '#0B57D0' },
  { id: 'material-purple', label: 'Material 紫', desc: '经典 M3 紫', hex: '#6750A4' },
  { id: 'sage-green', label: '鼠尾草绿', desc: '柔和森林绿', hex: '#146C2E' },
];

interface SettingsViewProps {
  boardName: string;
  onBoardNameChange: (name: string) => void;
  designStyle: DesignStyle;
  onDesignStyleChange: (style: DesignStyle) => void;
  liquidAccent: LiquidAccent;
  onLiquidAccentChange: (accent: LiquidAccent) => void;
  claudeAccent: ClaudeAccent;
  onClaudeAccentChange: (accent: ClaudeAccent) => void;
  googleAccent: GoogleAccent;
  onGoogleAccentChange: (accent: GoogleAccent) => void;
  colorMode: ColorMode;
  onColorModeChange: (mode: ColorMode) => void;
  doNotDisturb: boolean;
  onDoNotDisturbChange: (on: boolean) => void;
  autoAccept: boolean;
  onAutoAcceptChange: (on: boolean) => void;
  receiveAnimEnabled: boolean;
  onReceiveAnimEnabledChange: (on: boolean) => void;
  autoPresentOnApprove: boolean;
  onAutoPresentOnApproveChange: (on: boolean) => void;
  launchMinimizedOnBoot: boolean;
  onLaunchMinimizedOnBootChange: (on: boolean) => void;
  rssiPreset: RssiPreset;
  onRssiPresetChange: (preset: RssiPreset) => void;
  blockedCount: number;
  autoPurgeMins: number;
  onAutoPurgeMinsChange: (mins: number) => void;
  idleKeepaliveSecs: number;
  onIdleKeepaliveSecsChange: (secs: number) => void;
  runtimeDiag: RuntimeDiagnostics | null;
  onOpenAudioTest: () => void;
  onOpenSessionFolder: () => void;
  onRestartEngines: () => void;
  onResetDefaults: () => void;
  onBack: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  boardName,
  onBoardNameChange,
  designStyle,
  onDesignStyleChange,
  liquidAccent,
  onLiquidAccentChange,
  claudeAccent,
  onClaudeAccentChange,
  googleAccent,
  onGoogleAccentChange,
  colorMode,
  onColorModeChange,
  doNotDisturb,
  onDoNotDisturbChange,
  autoAccept,
  onAutoAcceptChange,
  receiveAnimEnabled,
  onReceiveAnimEnabledChange,
  autoPresentOnApprove,
  onAutoPresentOnApproveChange,
  launchMinimizedOnBoot,
  onLaunchMinimizedOnBootChange,
  rssiPreset,
  onRssiPresetChange,
  blockedCount,
  autoPurgeMins,
  onAutoPurgeMinsChange,
  idleKeepaliveSecs,
  onIdleKeepaliveSecsChange,
  runtimeDiag,
  onOpenAudioTest,
  onOpenSessionFolder,
  onRestartEngines,
  onResetDefaults,
  onBack,
}) => {
  const isEditorial = designStyle === 'claude';
  const [copiedDiag, setCopiedDiag] = useState(false);

  const styleBadgeText =
    designStyle === 'liquid-glass'
      ? 'Liquid Glass 纯白'
      : designStyle === 'claude'
        ? 'Claude 暖纸书刊'
        : 'Google 原生 M3';

  const handleCopyDiagnostics = () => {
    const report = [
      `MeepSend v0.1.0 (GPL-2.0-only) 会议室运维诊断报告`,
      `大屏名称: ${boardName}`,
      `设计风格: ${designStyle} (${colorMode})`,
      `自动接收: ${autoAccept ? '开启' : '关闭'} | 免打扰: ${doNotDisturb ? '开启' : '关闭'}`,
      `接收距离范围: ${RSSI_THRESHOLDS[rssiPreset].label} (${RSSI_THRESHOLDS[rssiPreset].dbm} dBm) | 已拦截隔壁: ${blockedCount} 次`,
      `单网卡热态保活: ${idleKeepaliveSecs} 秒 | 无人自动清理: ${autoPurgeMins} 分钟`,
      `流光动效: ${receiveAnimEnabled ? '开启(静默)' : '关闭'} | 开机悬浮窗: ${launchMinimizedOnBoot ? '开启' : '关闭'}`,
      `底层引擎: ${runtimeDiag ? (runtimeDiag.engineDetected ? runtimeDiag.enginePath ?? 'detected' : 'not-found') : 'web-preview'}`,
      `会话目录: ${runtimeDiag?.sessionDir ?? 'web-preview'}`,
    ].join('\n');

    void navigator.clipboard?.writeText(report).catch(() => {});
    setCopiedDiag(true);
    window.setTimeout(() => setCopiedDiag(false), 2000);
  };

  return (
    <>
      <div className="topbar-wrap">
        <header className="topbar settings-topbar">
          <div className="brand-row">
            <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onBack}>
              <ArrowLeftIcon size={16} />
              返回
            </button>
            <div style={{ minWidth: 0 }}>
              <h1 className="settings-page-title">大屏设置</h1>
              <div className="settings-page-sub">外观材质、自动接收、安全围栏与底层引擎</div>
            </div>
          </div>
          <span className="ui-chip">v0.1.0</span>
        </header>
      </div>

      <div className="board-shell">
        <main className="settings-grid">
          {/* Left Column: Appearance & Single-NIC Engine */}
          <section className="col-section">
            <div className="section-header">
              <h2 className="section-title">外观与液态玻璃材质</h2>
              <span className="ui-chip ui-chip-primary">{styleBadgeText}</span>
            </div>

            <SpotlightCard className="panel-card lg-surface">
              {/* Design Style Visual Preview Cards */}
              <div>
                <div className="setting-label" style={{ marginBottom: 8 }}>
                  设计语言
                </div>
                <div className="style-card-grid style-card-grid-3">
                  <button
                    className={`style-preview-card ${designStyle === 'liquid-glass' ? 'active' : ''}`}
                    onClick={() => onDesignStyleChange('liquid-glass')}
                  >
                    <div className="style-swatch-row">
                      <span className="swatch-mini" style={{ background: '#FFFFFF', borderColor: '#E5E7EB' }} />
                      <span className="swatch-mini" style={{ background: '#F3F6FA', borderColor: '#DCE3EC' }} />
                      <span className="swatch-mini" style={{ background: '#007AFF', borderColor: '#007AFF' }} />
                    </div>
                    <div className="style-card-title">
                      Liquid Glass 纯白
                      {designStyle === 'liquid-glass' && <CheckIcon size={14} />}
                    </div>
                    <div className="style-card-desc">极简纯白画布 · 液态折射玻璃 · 默认推荐</div>
                  </button>

                  <button
                    className={`style-preview-card ${designStyle === 'claude' ? 'active' : ''}`}
                    onClick={() => onDesignStyleChange('claude')}
                  >
                    <div className="style-swatch-row">
                      <span className="swatch-mini" style={{ background: '#F5F4ED', borderColor: '#E3DDD1' }} />
                      <span className="swatch-mini" style={{ background: '#FAF9F5', borderColor: '#E3DDD1' }} />
                      <span className="swatch-mini" style={{ background: '#C96442', borderColor: '#C96442' }} />
                    </div>
                    <div className="style-card-title">
                      Claude 暖纸
                      {designStyle === 'claude' && <CheckIcon size={14} />}
                    </div>
                    <div className="style-card-desc">暖羊皮纸护眼底色 · 1px 细线装帧</div>
                  </button>

                  <button
                    className={`style-preview-card ${designStyle === 'google' ? 'active' : ''}`}
                    onClick={() => onDesignStyleChange('google')}
                  >
                    <div className="style-swatch-row">
                      <span className="swatch-mini" style={{ background: '#F5F8FC', borderColor: '#D3DAE3' }} />
                      <span className="swatch-mini" style={{ background: '#EDF2F9', borderColor: '#D3DAE3' }} />
                      <span className="swatch-mini" style={{ background: '#0B57D0', borderColor: '#0B57D0' }} />
                    </div>
                    <div className="style-card-title">
                      Google M3
                      {designStyle === 'google' && <CheckIcon size={14} />}
                    </div>
                    <div className="style-card-desc">清爽纯平多级色阶 · 胶囊控件</div>
                  </button>
                </div>
              </div>

              {/* Accent Color Selector */}
              <div>
                <div className="setting-label" style={{ marginBottom: 8 }}>
                  主题强调色
                </div>
                <div className="accent-card-grid">
                  {designStyle === 'liquid-glass'
                    ? LIQUID_ACCENTS.map((a) => {
                        const active = liquidAccent === a.id;
                        return (
                          <button
                            key={a.id}
                            className={`accent-choice ${active ? 'active' : ''}`}
                            onClick={() => onLiquidAccentChange(a.id)}
                          >
                            <span className="accent-choice-dot" style={{ backgroundColor: a.hex }}>
                              {active && <CheckIcon size={13} />}
                            </span>
                            <div style={{ textAlign: 'left' }}>
                              <div className="accent-choice-name">{a.label}</div>
                              <div className="accent-choice-desc">{a.desc}</div>
                            </div>
                          </button>
                        );
                      })
                    : isEditorial
                      ? CLAUDE_ACCENTS.map((a) => {
                          const active = claudeAccent === a.id;
                          return (
                            <button
                              key={a.id}
                              className={`accent-choice ${active ? 'active' : ''}`}
                              onClick={() => onClaudeAccentChange(a.id)}
                            >
                              <span className="accent-choice-dot" style={{ backgroundColor: a.hex }}>
                                {active && <CheckIcon size={13} />}
                              </span>
                              <div style={{ textAlign: 'left' }}>
                                <div className="accent-choice-name">{a.label}</div>
                                <div className="accent-choice-desc">{a.desc}</div>
                              </div>
                            </button>
                          );
                        })
                      : GOOGLE_ACCENTS.map((a) => {
                          const active = googleAccent === a.id;
                          return (
                            <button
                              key={a.id}
                              className={`accent-choice ${active ? 'active' : ''}`}
                              onClick={() => onGoogleAccentChange(a.id)}
                            >
                              <span className="accent-choice-dot" style={{ backgroundColor: a.hex }}>
                                {active && <CheckIcon size={13} />}
                              </span>
                              <div style={{ textAlign: 'left' }}>
                                <div className="accent-choice-name">{a.label}</div>
                                <div className="accent-choice-desc">{a.desc}</div>
                              </div>
                            </button>
                          );
                        })}
                </div>
              </div>

              {/* Light / Dark Appearance */}
              <div className="setting-row">
                <div>
                  <div className="setting-label">明暗外观</div>
                  <div className="setting-desc">
                    {designStyle === 'liquid-glass'
                      ? '浅色为纯白透亮玻璃，深色为深空夜幕玻璃'
                      : isEditorial
                        ? '浅色为暖羊皮纸，深色为暖黑曜石'
                        : '浅色适合明亮会议室，深色适合关灯投影'}
                  </div>
                </div>
                <div className="seg-control seg-control-2" role="radiogroup" aria-label="明暗外观">
                  <button
                    role="radio"
                    aria-checked={colorMode === 'light'}
                    className={`seg-btn ${colorMode === 'light' ? 'active' : ''}`}
                    onClick={() => onColorModeChange('light')}
                  >
                    <SunIcon size={15} />
                    浅色
                  </button>
                  <button
                    role="radio"
                    aria-checked={colorMode === 'dark'}
                    className={`seg-btn ${colorMode === 'dark' ? 'active' : ''}`}
                    onClick={() => onColorModeChange('dark')}
                  >
                    <MoonIcon size={15} />
                    深色
                  </button>
                </div>
              </div>
            </SpotlightCard>

            {/* Single-NIC Engine Tuning & IT Diagnostics Card */}
            <SpotlightCard className="panel-card lg-surface" style={{ gap: 14 }}>
              <div className="setting-row" style={{ minHeight: 42 }}>
                <div>
                  <div className="setting-label">单网卡连传热态保活</div>
                  <div className="setting-desc">AirDrop 传完后保留短暂热态再还卡，避免连续多份文件反复切驱动</div>
                </div>
                <div className="seg-control seg-control-3" role="radiogroup" aria-label="单网卡热态保活时长">
                  {[5, 15, 30].map((secs) => {
                    const active = idleKeepaliveSecs === secs;
                    return (
                      <button
                        key={secs}
                        role="radio"
                        aria-checked={active}
                        className={`seg-btn ${active ? 'active' : ''}`}
                        onClick={() => onIdleKeepaliveSecsChange(secs)}
                      >
                        {secs}秒
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                style={{
                  borderTop: '1px solid var(--ui-outline-variant)',
                  paddingTop: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div className="setting-desc" style={{ marginTop: 0, wordBreak: 'break-all' }}>
                  {runtimeDiag
                    ? runtimeDiag.engineDetected
                      ? `引擎就绪：${runtimeDiag.enginePath ?? 'nekodrop-engine.exe'}`
                      : '未检测到 nekodrop-engine.exe（请安装 nekodrop 3.7.2）'
                    : '字体：Noto Sans SC Variable · 图标：STIX Two Text（均 SIL OFL 1.1）'}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    className="ui-btn ui-btn-surface ui-btn-compact"
                    onClick={onOpenSessionFolder}
                  >
                    <FolderIcon size={14} />
                    打开接收文件夹
                  </button>
                  <button
                    className="ui-btn ui-btn-surface ui-btn-compact"
                    onClick={onRestartEngines}
                  >
                    <RadioIcon size={14} />
                    重启底层引擎
                  </button>
                  <button
                    className={`ui-btn ui-btn-compact copy-morph-btn ${copiedDiag ? 'ui-btn-tonal copied' : 'ui-btn-surface'}`}
                    onClick={handleCopyDiagnostics}
                  >
                    {copiedDiag ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                    {copiedDiag ? '已复制诊断' : '复制诊断'}
                  </button>
                </div>
              </div>
            </SpotlightCard>
          </section>

          {/* Right Column: Meeting Room Identity & Privacy Guardrails */}
          <section className="col-section">
            <div className="section-header">
              <h2 className="section-title">会议室名称与接收策略</h2>
              <span className="ui-chip">
                <ShieldIcon size={13} />
                已拦截：{blockedCount}
              </span>
            </div>

            <SpotlightCard className="panel-card lg-surface">
              {/* Board Name Input */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 10, flexWrap: 'wrap' }}>
                  <span className="setting-label">会议室大屏名称</span>
                  <span style={{ fontSize: 12, color: 'var(--ui-supporting)' }}>
                    修改后实时同步至隔空投送显示名
                  </span>
                </div>
                <input
                  className="settings-text-input"
                  value={boardName}
                  onChange={(e) => onBoardNameChange(e.target.value)}
                  placeholder="例如：3楼 · 创新大会议室"
                  maxLength={32}
                />
              </div>

              {/* Ergonomic Touch Switch Matrix */}
              <div className="toggle-grid-2x2">
                <div className="toggle-tile">
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-label" style={{ fontSize: 14.5 }}>会议自动接收</div>
                    <div className="setting-desc" style={{ fontSize: 12 }}>免点确认 · 传完直接弹窗</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={autoAccept}
                    className={`ui-switch ${autoAccept ? 'on' : ''}`}
                    onClick={() => onAutoAcceptChange(!autoAccept)}
                  >
                    <span className="ui-switch-thumb">{autoAccept && !isEditorial && <CheckIcon size={12} />}</span>
                  </button>
                </div>

                <div className="toggle-tile">
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-label" style={{ fontSize: 14.5 }}>会议免打扰</div>
                    <div className="setting-desc" style={{ fontSize: 12 }}>汇报时暂停一切来件</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={doNotDisturb}
                    className={`ui-switch ${doNotDisturb ? 'on' : ''}`}
                    onClick={() => onDoNotDisturbChange(!doNotDisturb)}
                  >
                    <span className="ui-switch-thumb">{doNotDisturb && !isEditorial && <CheckIcon size={12} />}</span>
                  </button>
                </div>

                <div className="toggle-tile">
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-label" style={{ fontSize: 14.5 }}>边缘流光与粒子动效</div>
                    <div className="setting-desc" style={{ fontSize: 12 }}>静默展示进度与汇聚特效</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={receiveAnimEnabled}
                    className={`ui-switch ${receiveAnimEnabled ? 'on' : ''}`}
                    onClick={() => onReceiveAnimEnabledChange(!receiveAnimEnabled)}
                  >
                    <span className="ui-switch-thumb">{receiveAnimEnabled && !isEditorial && <CheckIcon size={12} />}</span>
                  </button>
                </div>

                <div className="toggle-tile">
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-label" style={{ fontSize: 14.5 }}>开机自启悬浮窗</div>
                    <div className="setting-desc" style={{ fontSize: 12 }}>一体机开机角落待命</div>
                  </div>
                  <button
                    role="switch"
                    aria-checked={launchMinimizedOnBoot}
                    className={`ui-switch ${launchMinimizedOnBoot ? 'on' : ''}`}
                    onClick={() => onLaunchMinimizedOnBootChange(!launchMinimizedOnBoot)}
                  >
                    <span className="ui-switch-thumb">
                      {launchMinimizedOnBoot && !isEditorial && <CheckIcon size={12} />}
                    </span>
                  </button>
                </div>
              </div>

              {/* Distance Range Filter */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                  <span className="setting-label">接收距离范围</span>
                  <span style={{ fontSize: 12.5, color: 'var(--ui-supporting)', fontVariantNumeric: 'tabular-nums' }}>
                    {RSSI_THRESHOLDS[rssiPreset].label} · {RSSI_THRESHOLDS[rssiPreset].desc}
                  </span>
                </div>
                <div className="seg-control" role="radiogroup" aria-label="接收距离范围">
                  {(Object.keys(RSSI_THRESHOLDS) as RssiPreset[]).map((key) => {
                    const active = rssiPreset === key;
                    return (
                      <button
                        key={key}
                        role="radio"
                        aria-checked={active}
                        className={`seg-btn ${active ? 'active' : ''}`}
                        onClick={() => onRssiPresetChange(key)}
                      >
                        {active && !isEditorial && <CheckIcon size={12} />}
                        {RSSI_THRESHOLDS[key].label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Auto Purge Timer */}
              <div className="setting-row">
                <div>
                  <div className="setting-label">无人操作自动清空</div>
                  <div className="setting-desc">超时无操作自动粉碎临时会议文件</div>
                </div>
                <div className="seg-control seg-control-3" role="radiogroup" aria-label="无人操作自动清空时长">
                  {[30, 60, 120].map((mins) => {
                    const active = autoPurgeMins === mins;
                    return (
                      <button
                        key={mins}
                        role="radio"
                        aria-checked={active}
                        className={`seg-btn ${active ? 'active' : ''}`}
                        onClick={() => onAutoPurgeMinsChange(mins)}
                      >
                        {mins}分
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Keep autoPresentOnApprove accessible cleanly */}
              <div
                className="setting-row"
                style={{ minHeight: 38, borderTop: '1px solid var(--ui-outline-variant)', paddingTop: 10 }}
              >
                <div>
                  <div className="setting-label" style={{ fontSize: 14.5 }}>手动确认时默认全屏演示</div>
                  <div className="setting-desc" style={{ fontSize: 12 }}>关闭动效时确认收件直接全屏上台</div>
                </div>
                <button
                  role="switch"
                  aria-checked={autoPresentOnApprove}
                  className={`ui-switch ${autoPresentOnApprove ? 'on' : ''}`}
                  onClick={() => onAutoPresentOnApproveChange(!autoPresentOnApprove)}
                >
                  <span className="ui-switch-thumb">
                    {autoPresentOnApprove && !isEditorial && <CheckIcon size={12} />}
                  </span>
                </button>
              </div>
            </SpotlightCard>
          </section>
        </main>

        {/* Bottom Ergonomic Touch Footer */}
        <footer className="bottom-dock">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onResetDefaults}>
              恢复默认
            </button>
            <button className="ui-btn ui-btn-tonal ui-btn-compact" onClick={onOpenAudioTest}>
              <VolumeIcon size={15} />
              音响测试
            </button>
          </div>
          <button className="ui-btn ui-btn-filled ui-btn-compact" onClick={onBack}>
            <ArrowLeftIcon size={15} />
            完成并返回
          </button>
        </footer>
      </div>
    </>
  );
};
