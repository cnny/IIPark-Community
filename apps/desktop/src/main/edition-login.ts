import type { BrowserWindow, IpcMain } from 'electron'

// Community runs locally without an official account.
export function registerEditionLogin(_ipc: IpcMain, _root: string, _window: () => BrowserWindow | null) {}
