// SPDX-License-Identifier: GPL-2.0-only
// Zero-dependency bridge to Tauri v2 backend commands when running inside the Windows Kiosk shell,
// with automatic graceful fallback to local simulator mode in plain browser preview.

interface TauriInternals {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

function getTauri(): TauriInternals | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

export function isTauriRuntime(): boolean {
  return getTauri() !== null;
}

export async function invokeDesktop<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  const tauri = getTauri();
  if (!tauri) return null;
  try {
    return await tauri.invoke<T>(cmd, args);
  } catch (err) {
    console.warn(`[MeepSend] Tauri invoke failed for ${cmd}:`, err);
    return null;
  }
}
