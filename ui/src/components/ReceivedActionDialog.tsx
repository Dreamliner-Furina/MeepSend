// SPDX-License-Identifier: GPL-2.0-only
import React, { useEffect, useId, useRef } from 'react';
import { BoardFile, formatBytes, protocolBadgeLabel } from '../lib/types';
import { CloseIcon, ExternalOpenIcon, FolderIcon, PlayIcon } from './MeepMark';

interface ReceivedActionDialogProps {
  files: BoardFile[];
  onOpenFile: (file: BoardFile) => void;
  onOpenFolder: (file: BoardFile) => void;
  onPresentInApp: (file: BoardFile) => void;
  onClose: () => void;
}

function fileKindLabel(category: BoardFile['category']): string {
  switch (category) {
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

export const ReceivedActionDialog: React.FC<ReceivedActionDialogProps> = ({
  files,
  onOpenFile,
  onOpenFolder,
  onPresentInApp,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const primaryFile = files[0];
  const open = files.length > 0;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss when tapping/clicking cleanly outside the modal card
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        onClose();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [onClose]);

  if (!primaryFile) return null;

  const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);

  return (
    <dialog
      ref={dialogRef}
      className="received-action-dialog lg-surface"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="received-dialog-inner">
        <div className="received-dialog-header">
          <div className="received-dialog-pill">
            <span className="ai-spectrum-dot" aria-hidden="true" />
            <span>接收完成 · {protocolBadgeLabel(primaryFile.protocol)}</span>
          </div>
          <button
            type="button"
            className="remove-icon-btn"
            style={{ width: 34, height: 34 }}
            onClick={onClose}
            aria-label="关闭窗口"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="received-file-hero">
          <div className={`received-file-emblem ${primaryFile.category}`}>
            <span>{fileKindLabel(primaryFile.category)}</span>
          </div>
          <div className="received-file-info">
            <h1 id={titleId} className="received-file-title" title={primaryFile.name}>
              {primaryFile.name}
            </h1>
            <div className="received-file-meta">
              来自 {primaryFile.senderName}
              {files.length > 1 ? ` · 共 ${files.length} 份文件` : ''} · {formatBytes(totalBytes)}
            </div>
            <div className="received-file-path" title={primaryFile.localPath}>
              {primaryFile.localPath}
            </div>
          </div>
        </div>

        {files.length > 1 && (
          <div className="received-extra-list">
            {files.slice(0, 4).map((f) => (
              <div key={f.id} className="received-extra-chip">
                {f.name}
              </div>
            ))}
            {files.length > 4 && <div className="received-extra-chip">+{files.length - 4} 份</div>}
          </div>
        )}

        <div className="received-primary-actions">
          <button
            type="button"
            autoFocus
            className="ui-btn ui-btn-filled received-action-btn"
            onClick={() => {
              onOpenFile(primaryFile);
              onClose();
            }}
          >
            <ExternalOpenIcon size={17} />
            直接打开文件
          </button>
          <button
            type="button"
            className="ui-btn ui-btn-tonal received-action-btn"
            onClick={() => {
              onOpenFolder(primaryFile);
              onClose();
            }}
          >
            <FolderIcon size={17} />
            打开所在文件夹
          </button>
        </div>

        <div className="received-secondary-actions">
          <button
            type="button"
            className="ui-btn ui-btn-surface ui-btn-compact"
            onClick={() => {
              onPresentInApp(primaryFile);
              onClose();
            }}
          >
            <PlayIcon size={13} />
            大屏内置演示
          </button>
          <button type="button" className="ui-btn ui-btn-surface ui-btn-compact" onClick={onClose}>
            稍后处理
          </button>
        </div>
      </div>
    </dialog>
  );
};
