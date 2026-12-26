// SPDX-License-Identifier: GPL-2.0-only
import React, { useMemo, useState } from 'react';
import { CheckIcon, CloseIcon, SendIcon } from './MeepMark';
import { BoardFile, TransferProtocol, formatBytes, protocolBadgeLabel } from '../lib/types';

interface CrossRelayDialogProps {
  initialFile: BoardFile;
  allFiles: BoardFile[];
  onClose: () => void;
  onConfirmRelay: (files: BoardFile[], targetProtocol: TransferProtocol) => void;
}

export const CrossRelayDialog: React.FC<CrossRelayDialogProps> = ({
  initialFile,
  allFiles,
  onClose,
  onConfirmRelay,
}) => {
  // Default target protocol: if file came from Apple, highlight Xiaomi relay hint (or keep user's choice easy)
  const defaultTarget: TransferProtocol =
    initialFile.protocol === 'xiaomi-mta-v1' ? 'xiaomi-mta-v1' : 'air-drop';
  const [targetProtocol, setTargetProtocol] = useState<TransferProtocol>(defaultTarget);
  const [selectedIds, setSelectedIds] = useState<string[]>([initialFile.id]);

  const selectedFiles = useMemo(
    () => allFiles.filter((f) => selectedIds.includes(f.id)),
    [allFiles, selectedIds],
  );
  const totalBytes = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + f.sizeBytes, 0),
    [selectedFiles],
  );

  const toggleId = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const allSelected = selectedIds.length === allFiles.length;

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="跨生态离线发回手机">
      <div className="dialog-card" style={{ width: 'min(720px, 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <span className="ui-chip ui-chip-primary">跨生态离线接力 · 零流量免网</span>
            <h2 className="dialog-title" style={{ margin: '10px 0 0' }}>
              发回参会者手机
            </h2>
          </div>
          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onClose} aria-label="关闭">
            <CloseIcon />
          </button>
        </div>

        {/* Target Ecosystem Cards */}
        <div>
          <div className="setting-label" style={{ marginBottom: 10 }}>
            1. 选择接收手机阵营（支持苹果 ↔ 小米跨生态互转）
          </div>
          <div className="style-card-grid">
            <button
              className={`style-preview-card ${targetProtocol === 'air-drop' ? 'active' : ''}`}
              onClick={() => setTargetProtocol('air-drop')}
            >
              <div className="style-card-title">
                发给苹果设备 · AirDrop
                {targetProtocol === 'air-drop' && <CheckIcon size={16} />}
              </div>
              <div className="style-card-desc">
                iPhone / iPad / Mac 打开「隔空投送 → 所有人」，大屏将瞬时切入 AWDL 离线回传
              </div>
            </button>

            <button
              className={`style-preview-card ${targetProtocol === 'xiaomi-mta-v1' ? 'active' : ''}`}
              onClick={() => setTargetProtocol('xiaomi-mta-v1')}
            >
              <div className="style-card-title">
                发给小米/安卓 · 互传 MTA v1
                {targetProtocol === 'xiaomi-mta-v1' && <CheckIcon size={16} />}
              </div>
              <div className="style-card-desc">
                小米 / 红米 / vivo / OPPO / 荣耀打开「互传」，无需 Wi-Fi 与账号秒速离线直传
              </div>
            </button>
          </div>
        </div>

        {/* Batch Multi-File Picker */}
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="setting-label">
              2. 打包发送文件（已选 {selectedFiles.length} 项 · {formatBytes(totalBytes)}）
            </span>
            {allFiles.length > 1 && (
              <button
                className="ui-btn ui-btn-surface ui-btn-compact"
                style={{ minHeight: 36, padding: '0 12px', fontSize: 13 }}
                onClick={() => setSelectedIds(allSelected ? [initialFile.id] : allFiles.map((f) => f.id))}
              >
                {allSelected ? '仅选当前文件' : `全选全部 (${allFiles.length})`}
              </button>
            )}
          </div>
          <div className="relay-file-list">
            {allFiles.map((file) => {
              const checked = selectedIds.includes(file.id);
              return (
                <button
                  key={file.id}
                  className={`relay-file-item ${checked ? 'checked' : ''}`}
                  onClick={() => toggleId(file.id)}
                >
                  <span className={`relay-checkbox ${checked ? 'checked' : ''}`}>
                    {checked && <CheckIcon size={13} />}
                  </span>
                  <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <div className="relay-file-name">{file.name}</div>
                    <div className="relay-file-meta">
                      来源：{file.senderName} · {protocolBadgeLabel(file.protocol)} · {formatBytes(file.sizeBytes)}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="dialog-actions">
          <button className="ui-btn ui-btn-xl ui-btn-surface" onClick={onClose}>
            取消
          </button>
          <button
            className="ui-btn ui-btn-xl ui-btn-filled"
            disabled={selectedFiles.length === 0}
            onClick={() => onConfirmRelay(selectedFiles, targetProtocol)}
          >
            <SendIcon />
            {targetProtocol === 'air-drop' ? '通过 AirDrop 发出' : '通过小米互传发出'}
            （{selectedFiles.length} 份）
          </button>
        </div>
      </div>
    </div>
  );
};
