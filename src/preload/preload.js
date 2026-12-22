// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getFilePath: (file) => webUtils.getPathForFile(file),
  listResources: (sessionId) => ipcRenderer.invoke('resource:list', sessionId),
  removeResource: (sessionId, resourceId) => ipcRenderer.invoke('resource:remove', sessionId, resourceId),

  // Memory (imported + in-app conversation history)
  importHistory: (filePath) => ipcRenderer.invoke('memory:import', filePath),
  memoryStats: () => ipcRenderer.invoke('memory:stats'),
  memoryList: (filter) => ipcRenderer.invoke('memory:list', filter),
  memoryGet: (threadId) => ipcRenderer.invoke('memory:get', threadId),
  memorySearch: (query, filter) => ipcRenderer.invoke('memory:search', query, filter),
  memoryDeleteSource: (source) => ipcRenderer.invoke('memory:delete-source', source),
  memoryDeleteThreads: (ids) => ipcRenderer.invoke('memory:delete-threads', ids),
  memoryClearImported: () => ipcRenderer.invoke('memory:clear-imported'),
  memoryAttachToChat: (sessionId, threadId) => ipcRenderer.invoke('memory:attach-to-chat', sessionId, threadId),

  // Live sync from coding agents (Claude Code, Codex, Gemini CLI, Antigravity) on this computer
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  syncSet: (source, on) => ipcRenderer.invoke('sync:set', source, on),
  onSyncStatus: (cb) => {
    ipcRenderer.removeAllListeners('sync:status');
    ipcRenderer.on('sync:status', (_e, status) => cb(status));
  },
  onSynced: (cb) => {
    ipcRenderer.removeAllListeners('sync:synced');
    ipcRenderer.on('sync:synced', (_e, result) => cb(result));
  },

  onMemoryProgress: (cb) => {
    ipcRenderer.removeAllListeners('memory:progress');
    ipcRenderer.on('memory:progress', (_e, stats) => cb(stats));
  },

  appVersion: () => ipcRenderer.invoke('app:version'),
  appDocument: (name) => ipcRenderer.invoke('app:document', name),
  checkOllama: () => ipcRenderer.invoke('ollama:check'),
  findOllama: () => ipcRenderer.invoke('ollama:find'),
  startOllama: () => ipcRenderer.invoke('ollama:start'),
  installOllama: () => ipcRenderer.invoke('ollama:install'),
  cancelOllamaInstall: () => ipcRenderer.invoke('ollama:install-cancel'),
  openOllamaDownloadPage: () => ipcRenderer.invoke('ollama:open-download-page'),
  onOllamaInstallProgress: (cb) => {
    ipcRenderer.removeAllListeners('ollama:install-progress');
    ipcRenderer.on('ollama:install-progress', (_e, progress) => cb(progress));
  },
  listModels: () => ipcRenderer.invoke('ollama:list-models'),
  // Cloud models (Gemini) with the user's own API key: a key is sent once to be saved, never read back
  cloudStatus: () => ipcRenderer.invoke('cloud:status'),
  cloudSetKey: (provider, key) => ipcRenderer.invoke('cloud:set-key', provider, key),
  cloudClearKey: (provider) => ipcRenderer.invoke('cloud:clear-key', provider),
  getHardware: () => ipcRenderer.invoke('system:hardware'),
  // Ollama's compact chat memory (8-bit context cache): status, and on/off (restarts Ollama)
  ollamaMemoryStatus: () => ipcRenderer.invoke('ollama:memory-status'),
  ollamaSetCompact: (on) => ipcRenderer.invoke('ollama:set-compact', on),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpConnectDesktop: () => ipcRenderer.invoke('mcp:connect-desktop'),
  mcpDisconnectDesktop: () => ipcRenderer.invoke('mcp:disconnect-desktop'),
  pullModel: (modelName) => ipcRenderer.invoke('ollama:pull-model', modelName),
  pendingDownloads: () => ipcRenderer.invoke('downloads:pending'),
  discardPendingDownload: (modelName) => ipcRenderer.invoke('downloads:discard', modelName),
  deleteModel: (modelName) => ipcRenderer.invoke('ollama:delete-model', modelName),
  onPullProgress: (cb) => {
    ipcRenderer.removeAllListeners('ollama:pull-progress');
    ipcRenderer.on('ollama:pull-progress', (_e, status) => cb(status));
  },

  chatList: () => ipcRenderer.invoke('chat:list'),
  chatCreate: () => ipcRenderer.invoke('chat:create'),
  chatGet: (id) => ipcRenderer.invoke('chat:get', id),
  chatDelete: (id) => ipcRenderer.invoke('chat:delete', id),
  // The main process owns the memory; only the message (and any attached past conversations) goes over IPC.
  chatSend: (sessionId, userText, modelName, documents = []) =>
    ipcRenderer.invoke('chat:send', sessionId, userText, modelName, documents),

  chatStop: (sessionId) => ipcRenderer.invoke('chat:stop', sessionId),
  // Streamed updates carry { sessionId, … } so they reach the right chat
  onChatToken: (cb) => {
    ipcRenderer.removeAllListeners('chat:token');
    ipcRenderer.on('chat:token', (_e, data) => cb(data));
  },
  onSessionUpdated: (cb) => {
    ipcRenderer.removeAllListeners('chat:session-updated');
    ipcRenderer.on('chat:session-updated', (_e, data) => cb(data));
  },
  onChatSources: (cb) => {
    ipcRenderer.removeAllListeners('chat:sources');
    ipcRenderer.on('chat:sources', (_e, data) => cb(data));
  },
  onChatStatus: (cb) => {
    ipcRenderer.removeAllListeners('chat:status');
    ipcRenderer.on('chat:status', (_e, data) => cb(data));
  }
});
