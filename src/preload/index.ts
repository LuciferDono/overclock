import { contextBridge, ipcRenderer } from 'electron';
import type { CoreEvent, OverclockApi } from '../core/types';

// Every API method maps 1:1 to an `oc:<name>` IPC handler in main.
const methods = [
  'snapshot', 'startServices', 'stopServices', 'killSwitch', 'rotateSecret', 'updateSettings',
  'addAccount', 'renameAccount', 'rotateAccount', 'removeAccount',
  'addProject', 'updateProject', 'removeProject', 'setActiveProject', 'pickFolder',
  'decideApproval', 'resolveStep', 'setSessionAutoApprove',
  'createTask', 'cancelTask', 'retryTask', 'startTaskInChat',
  'clearPlan', 'copyResumePrompt', 'stopProcess', 'processOutput', 'clearActivity',
  'renameChat', 'deleteChat', 'exportChat', 'chatActivity', 'importClaudeExport',
  'telegramStartLink', 'testNotification', 'copyText', 'openExternal',
] as const;

const api = Object.fromEntries(
  methods.map((m) => [m, (...args: unknown[]) => ipcRenderer.invoke(`oc:${m}`, ...args)]),
) as unknown as OverclockApi;

api.onEvent = (cb: (e: CoreEvent) => void) => {
  const listener = (_: unknown, e: CoreEvent) => cb(e);
  ipcRenderer.on('oc:event', listener);
  return () => ipcRenderer.removeListener('oc:event', listener);
};

contextBridge.exposeInMainWorld('overclock', api);
