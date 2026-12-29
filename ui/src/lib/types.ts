// SPDX-License-Identifier: GPL-2.0-only
export type Protocol = 'air-drop' | 'xiaomi-mta-v1' | 'local-board';

export type TransferProtocol = 'air-drop' | 'xiaomi-mta-v1';

export type Direction = 'inbound' | 'outbound';

export type FileCategory = 'presentation' | 'document' | 'image' | 'video' | 'note' | 'other';

export type NicPhase =
  | 'idle-windows-owned'
  | 'acquiring-air-drop'
  | 'active-air-drop'
  | 'active-mta-v1'
  | 'releasing-to-windows';

export type RssiPreset = 'strict-room' | 'standard-room' | 'open-hall' | 'disabled';

export interface TransferRequest {
  id: string;
  protocol: TransferProtocol;
  direction: Direction;
  peerId: string;
  peerName: string;
  peerBrand: string;
  rssiDbm: number | null;
  fileNames: string[];
  totalBytes: number;
  createdAtMs: number;
}

export interface BoardFile {
  id: string;
  name: string;
  localPath: string;
  sizeBytes: number;
  category: FileCategory;
  senderName: string;
  protocol: Protocol;
  receivedAtMs: number;
  pinned?: boolean;
  /** Optional browser object URL for locally imported images or saved annotated snapshots. */
  previewUrl?: string;
  /** Optional plain-text / markdown body for offline meeting memos. */
  textContent?: string;
}

export interface DiscoveredPeer {
  id: string;
  name: string;
  model: string;
  protocol: TransferProtocol;
}

export interface CoordinatorLog {
  id: string;
  time: string;
  level: 'info' | 'warn' | 'success';
  text: string;
}

export const RSSI_THRESHOLDS: Record<RssiPreset, { dbm: number; label: string; desc: string }> = {
  'strict-room': { dbm: -58, label: '1.5–3 米', desc: '仅限屏前小范围，防隔壁误发' },
  'standard-room': { dbm: -68, label: '3–6 米', desc: '常规会议室范围（推荐默认）' },
  'open-hall': { dbm: -82, label: '6–12 米', desc: '大型会议室 / 报告厅' },
  disabled: { dbm: -127, label: '不限距离', desc: '允许附近任意可连接设备' },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function categoryOf(filename: string): FileCategory {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (['ppt', 'pptx', 'key', 'odp'].includes(ext)) return 'presentation';
  if (['md', 'txt'].includes(ext)) return 'note';
  if (['pdf', 'doc', 'docx', 'xls', 'xlsx'].includes(ext)) return 'document';
  if (['jpg', 'jpeg', 'png', 'heic', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'mkv', 'webm'].includes(ext)) return 'video';
  return 'other';
}

export function protocolBadgeLabel(protocol: Protocol): string {
  if (protocol === 'air-drop') return 'AirDrop';
  if (protocol === 'xiaomi-mta-v1') return '小米 MTA v1';
  return '本机大屏';
}
