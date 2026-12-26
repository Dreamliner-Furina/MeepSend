// SPDX-License-Identifier: GPL-2.0-only
import React, { useState } from 'react';
import { CloseIcon, NoteIcon } from './MeepMark';

interface QuickNoteDialogProps {
  boardName: string;
  onClose: () => void;
  onSaveNote: (title: string, content: string) => void;
}

const TEMPLATES: { id: string; label: string; title: string; body: string }[] = [
  {
    id: 'minutes',
    label: '会议结论与待办',
    title: '会议纪要与行动项',
    body: `# 会议核心结论\n- \n\n# 后续行动项（Action Items）\n- [ ] 负责人：  ｜  截止日期：  ｜  事项：\n- [ ] 负责人：  ｜  截止日期：  ｜  事项：\n`,
  },
  {
    id: 'handout',
    label: '资料与联系备忘',
    title: '会后资料与联络备忘',
    body: `# 会议资料说明\n- 本次演示文件已通过 MeepSend 离线汇总，散会前可凭 iPhone / 小米手机一键离线带走。\n\n# 关键信息备忘\n- 联系人：\n- 下次评审时间：\n`,
  },
  {
    id: 'blank',
    label: '空白白板速记',
    title: '大屏速记',
    body: '',
  },
];

export const QuickNoteDialog: React.FC<QuickNoteDialogProps> = ({ boardName, onClose, onSaveNote }) => {
  const [title, setTitle] = useState(TEMPLATES[0].title);
  const [content, setContent] = useState(TEMPLATES[0].body);

  const insertActionItem = () => {
    const stamp = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    setContent((prev) => `${prev}${prev.endsWith('\n') || prev === '' ? '' : '\n'}- [ ] [${stamp}] `);
  };

  const handleSubmit = () => {
    const cleanTitle = title.trim() || '会议速记';
    const cleanBody = content.trim() || `记录于 ${boardName}`;
    onSaveNote(cleanTitle, cleanBody);
  };

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="大屏会议速记">
      <div className="dialog-card" style={{ width: 'min(760px, 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <span className="ui-chip ui-chip-primary">离线白板速记 · 散会直接发回全员手机</span>
            <h2 className="dialog-title" style={{ margin: '10px 0 0' }}>
              新建会议纪要 / 行动项
            </h2>
          </div>
          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onClose} aria-label="关闭">
            <CloseIcon />
          </button>
        </div>

        {/* Template selector */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              className="ui-btn ui-btn-surface ui-btn-compact"
              style={{ minHeight: 40, fontSize: 13.5 }}
              onClick={() => {
                setTitle(tpl.title);
                setContent(tpl.body);
              }}
            >
              {tpl.label}
            </button>
          ))}
          <button
            className="ui-btn ui-btn-tonal ui-btn-compact"
            style={{ minHeight: 40, fontSize: 13.5, marginLeft: 'auto' }}
            onClick={insertActionItem}
          >
            + 插入时间戳待办项
          </button>
        </div>

        <input
          className="settings-text-input"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="纪要标题（自动生成 .md 文件）"
          maxLength={40}
        />

        <textarea
          className="note-textarea"
          rows={8}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="在此输入会议结论、关键数字或待办项，保存后自动加入会议文件栏，支持全屏朗读或 AirDrop / 小米互传离线分发..."
        />

        <div className="dialog-actions">
          <button className="ui-btn ui-btn-xl ui-btn-surface" onClick={onClose}>
            取消
          </button>
          <button className="ui-btn ui-btn-xl ui-btn-filled" onClick={handleSubmit}>
            <NoteIcon />
            保存为会议文件（.md）
          </button>
        </div>
      </div>
    </div>
  );
};
