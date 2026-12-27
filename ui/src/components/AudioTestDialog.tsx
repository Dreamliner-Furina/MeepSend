// SPDX-License-Identifier: GPL-2.0-only
import React, { useEffect, useRef, useState } from 'react';
import { CloseIcon, LoopIcon, MusicIcon, PauseIcon, PlayIcon, UploadIcon, VolumeIcon } from './MeepMark';
import { SlidingNumber } from './MotionPrimitives';
import { formatBytes } from '../lib/types';

interface AudioTestDialogProps {
  onClose: () => void;
}

const VOLUME_PRESETS = [
  { label: '静音', value: 0 },
  { label: '轻柔 30%', value: 30 },
  { label: '标准 65%', value: 65 },
  { label: '最大 100%', value: 100 },
];

function formatDuration(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return '00:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Generate a tiny, gentle 1.6s stereo calibration WAV Blob in memory so admins can still test speakers without bringing an MP3. */
function buildBuiltInTestToneUrl(): string {
  const sampleRate = 22050;
  const durationSec = 1.6;
  const numSamples = Math.floor(sampleRate * durationSec);
  const numChannels = 2;
  const byteRate = sampleRate * numChannels * 2;
  const dataSize = numSamples * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  // Two gentle warm major-chord tones: Left channel (0.0-0.75s), Right channel (0.85-1.6s)
  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    let left = 0;
    let right = 0;
    if (t < 0.75) {
      const env = Math.sin(Math.min(1, t / 0.04) * (Math.PI / 2)) * Math.sin(Math.min(1, (0.75 - t) / 0.12) * (Math.PI / 2));
      left = (Math.sin(2 * Math.PI * 440 * t) * 0.55 + Math.sin(2 * Math.PI * 554.37 * t) * 0.35) * env * 0.5;
    } else if (t >= 0.85) {
      const lt = t - 0.85;
      const env = Math.sin(Math.min(1, lt / 0.04) * (Math.PI / 2)) * Math.sin(Math.min(1, (0.75 - lt) / 0.12) * (Math.PI / 2));
      right = (Math.sin(2 * Math.PI * 523.25 * lt) * 0.55 + Math.sin(2 * Math.PI * 659.25 * lt) * 0.35) * env * 0.5;
    }
    view.setInt16(offset, Math.round(left * 32767), true);
    view.setInt16(offset + 2, Math.round(right * 32767), true);
    offset += 4;
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export const AudioTestDialog: React.FC<AudioTestDialogProps> = ({ onClose }) => {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioName, setAudioName] = useState<string>('');
  const [audioSize, setAudioSize] = useState<number | null>(null);
  const [isBuiltInTone, setIsBuiltInTone] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(true);
  const [volumePct, setVolumePct] = useState(65);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);

  // Clean up object URL and stop playback when dialog closes
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
      }
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  // Sync volume & loop attributes cleanly to native <audio> element
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = Math.min(1, Math.max(0, volumePct / 100));
    el.loop = looping;
  }, [volumePct, looping, audioUrl]);

  const replaceAudioSource = (url: string, name: string, size: number | null, builtIn: boolean) => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
    }
    activeUrlRef.current = url;
    setAudioUrl(url);
    setAudioName(name);
    setAudioSize(size);
    setIsBuiltInTone(builtIn);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setErrorMsg(null);
  };

  const handleLoadFile = (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    replaceAudioSource(url, file.name, file.size, false);
  };

  const handleUseBuiltInTone = () => {
    const url = buildBuiltInTestToneUrl();
    replaceAudioSource(url, '内置左右声道立体声校准音（WAV）', null, true);
    // Auto-start built-in test tone for immediate feedback
    window.setTimeout(() => {
      const el = audioRef.current;
      if (!el) return;
      el.volume = volumePct / 100;
      el.loop = looping;
      void el.play().then(() => setPlaying(true)).catch(() => {
        setErrorMsg('无法自动播放，请点击下方「播放测试」按钮。');
      });
    }, 60);
  };

  const handleTogglePlay = () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      setErrorMsg(null);
      el.volume = volumePct / 100;
      el.loop = looping;
      void el
        .play()
        .then(() => setPlaying(true))
        .catch(() => {
          setErrorMsg('音频解码或播放失败，请尝试 MP3 / WAV / M4A 等常见格式。');
        });
    }
  };

  const handleStop = () => {
    const el = audioRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setCurrentTime(0);
    setPlaying(false);
  };

  const handleSeek = (nextSecs: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = nextSecs;
    setCurrentTime(nextSecs);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.stopPropagation();
    setDragActive(false);
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const f = e.dataTransfer.files[0];
    if (f) handleLoadFile(f);
  };

  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-label="设备音频与音量测试">
      <div className="dialog-card" style={{ width: 'min(720px, 100%)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div>
            <span className="ui-chip ui-chip-primary">会前音响调试 · 本地离线播放</span>
            <h2 className="dialog-title" style={{ margin: '10px 0 0' }}>
              设备音频与音量测试
            </h2>
          </div>
          <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={onClose} aria-label="关闭音频测试">
            <CloseIcon />
            关闭
          </button>
        </div>

        {/* Hidden local audio picker */}
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
          style={{ display: 'none' }}
          onChange={(e) => {
            handleLoadFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {/* Upload / Drop Custom Audio Area */}
        <div
          className={`audio-drop-box ${dragActive ? 'dragging' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDropFile}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, minWidth: 0, flex: 1 }}>
            <div className="audio-icon-badge">
              <MusicIcon size={22} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="audio-track-name">
                {audioName || '请上传本地音频文件，或使用内置立体声校准音'}
              </div>
              <div className="audio-track-sub">
                {audioName
                  ? isBuiltInTone
                    ? '先左声道、后右声道轻柔双音 · 方便排查会议室功放左右声道'
                    : `本地音频已就绪${audioSize !== null ? ` · ${formatBytes(audioSize)}` : ''} · 仅在内存离线播放，关闭自动释放`
                  : '支持 MP3 / WAV / M4A / FLAC / OGG，可点击右侧上传或直接拖入音频文件'}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexShrink: 0, flexWrap: 'wrap' }}>
            <button className="ui-btn ui-btn-filled ui-btn-compact" onClick={() => inputRef.current?.click()}>
              <UploadIcon size={16} />
              上传音频
            </button>
            <button className="ui-btn ui-btn-surface ui-btn-compact" onClick={handleUseBuiltInTone}>
              内置校准音
            </button>
          </div>
        </div>

        {/* Native Audio Element (zero extra JS decoder overhead) */}
        {audioUrl && (
          <audio
            ref={audioRef}
            src={audioUrl}
            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
            onEnded={() => {
              if (!looping) setPlaying(false);
            }}
            onError={() => {
              setPlaying(false);
              setErrorMsg('浏览器无法解码此音频格式，建议改用 MP3 / WAV / M4A 文件测试。');
            }}
          />
        )}

        {errorMsg && <div className="privacy-banner">{errorMsg}</div>}

        {/* Playback Controls + Progress Bar */}
        <div className="audio-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                className="ui-btn ui-btn-filled ui-btn-compact"
                disabled={!audioUrl}
                onClick={handleTogglePlay}
              >
                {playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                {playing ? '暂停播放' : '播放测试'}
              </button>
              <button
                className="ui-btn ui-btn-surface ui-btn-compact"
                disabled={!audioUrl}
                onClick={handleStop}
              >
                停止归零
              </button>
              <button
                className={`ui-btn ui-btn-compact ${looping ? 'ui-btn-tonal' : 'ui-btn-surface'}`}
                onClick={() => setLooping((v) => !v)}
                title="开启循环播放后可走到会议室后排听测音量"
              >
                <LoopIcon size={15} />
                {looping ? '循环播放：开' : '循环播放：关'}
              </button>
            </div>

            <span className="audio-time-label">
              {formatDuration(currentTime)} / {formatDuration(duration)}
            </span>
          </div>

          <input
            type="range"
            className="touch-range"
            min={0}
            max={duration || 1}
            step={0.1}
            value={Math.min(currentTime, duration || 1)}
            disabled={!audioUrl || duration <= 0}
            aria-label="播放进度"
            onChange={(e) => handleSeek(Number(e.target.value))}
          />
        </div>

        {/* Touch Volume Control */}
        <div className="audio-panel">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <VolumeIcon size={19} />
              <span className="setting-label">测试输出音量</span>
            </div>
            <span className="audio-volume-readout">
              <SlidingNumber value={volumePct} suffix="%" />
            </span>
          </div>

          <input
            type="range"
            className="touch-range"
            min={0}
            max={100}
            step={1}
            value={volumePct}
            aria-label="测试输出音量百分比"
            onChange={(e) => setVolumePct(Number(e.target.value))}
          />

          <div className="seg-control" role="group" aria-label="快捷音量档位">
            {VOLUME_PRESETS.map((preset) => (
              <button
                key={preset.value}
                className={`seg-btn ${volumePct === preset.value ? 'active' : ''}`}
                onClick={() => setVolumePct(preset.value)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-desc" style={{ marginTop: -4 }}>
          提示：若调节音量后仍听不到声音，请检查 Windows 任务栏右下角音频输出设备是否已切换至会议室大屏功放 / HDMI 音响，并确认系统主音量未静音。
        </div>
      </div>
    </div>
  );
};
