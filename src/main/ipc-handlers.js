// Copyright (C) 2026 Makarious Robert
// SPDX-License-Identifier: AGPL-3.0-or-later
const { ipcMain: electronIpcMain, dialog, BrowserWindow, shell, app, clipboard, nativeImage } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const { parseAnyExport } = require('./parser/chatgpt-parser');
const { parseDocumentFile, parseTextContent } = require('./parser/document-parser');
const resourceTools = require('./tools/resource-tools');

/** Index an attached file for search in the background, so the first question about it is fast. */
function indexInBackground(sessionId, resource) {
  resourceTools.indexResource(sessionId, resource).catch(() => {});
}
const ollama = require('./ollama/ollama-client');
const cloud = require('./cloud/providers');
const ollamaInstaller = require('./ollama/ollama-installer');
const ollamaConfig = require('./ollama/ollama-config');
const downloads = require('./downloads');
const store  = require('./store/chat-store');
const { getMemory } = require('./memory');
const mcpConnect = require('./mcp/connect');
const { getHardware } = require('./hardware');
const { tokenize } = require('./memory/bm25');
const { computeWrapped } = require('./memory/wrapped');
const { LiveSync } = require('./sync/live-sync');

let activeWorkspacePath = null;
// Answers being written, by chat — so the Stop button can stop one
const activeRuns = new Map(); // sessionId → AbortController
const pendingPermissions = new Map();

// Every IPC route can read local files, run tools, or approve its own tool
// permissions, so only our own bundled UI page may call them — never some
// other page that ended up in a window (see the navigation lock in index.js).
const TRUSTED_PAGE_URL = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href.toLowerCase();

function isTrustedSender(event) {
  const frame = event.senderFrame;
  if (!frame || !frame.url) return false;
  const url = frame.url.split(/[?#]/)[0].toLowerCase();
  return url === TRUSTED_PAGE_URL;
}

const ipcMain = {
  handle(channel, listener) {
    electronIpcMain.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event)) {
        console.warn(`Blocked IPC "${channel}" from untrusted sender: ${event.senderFrame && event.senderFrame.url}`);
        return { success: false, error: 'Untrusted sender.' };
      }
      return listener(event, ...args);
    });
  },
  on(channel, listener) {
    electronIpcMain.on(channel, (event, ...args) => {
      if (!isTrustedSender(event)) {
        console.warn(`Blocked IPC "${channel}" from untrusted sender: ${event.senderFrame && event.senderFrame.url}`);
        return;
      }
      listener(event, ...args);
    });
  }
};

/**
 * "Continue" handling: only when the user explicitly asks to continue AND
 * the previous reply actually looks cut off. Previously single words like
 * "next", "more" or "proceed" were rewritten into "continue your last reply
 * verbatim" — which broke real requests ("proceed" usually means "go ahead
 * with what you proposed", i.e. new work, not more of the same text).
 */
const CONTINUE_TRIGGERS = /^(please\s+)?(continue|go on|keep going|carry on|continue writing|finish it|complete it|finish (the|your) (answer|response|reply))(\s+please)?[.!]?$/i;

function looksCutOff(text) {
  const t = String(text || '').trimEnd();
  if (!t) return false;
  if (((t.match(/```/g) || []).length) % 2 === 1) return true; // unclosed code block
  // Finished replies usually end in punctuation, a closing bracket/quote, a code fence or an emoji.
  return !/[.!?:;)\]}"'`*…؟۔]$|\p{Extended_Pictographic}$/u.test(t);
}

/**
 * What to search the memory for. The user's own message — not the whole
 * recent conversation: mixing in long assistant replies used to push the
 * actual question out of the (length-limited) search query. A very short
 * follow-up ("and the other one?") gets the previous user message for context.
 */
function buildMemoryQuery(userText, history) {
  const text = String(userText || '').trim();
  if (!text) return null;
  const words = text.split(/\s+/).length;
  if (words >= 6) return text;
  const prevUser = [...(history || [])].reverse().find((m) => m.role === 'user' && m.text && m.text.trim());
  return prevUser ? `${prevUser.text.trim().slice(0, 300)} ${text}` : text;
}

// The memory citations an answer makes: [M1], [M1, M3], [M2–M4] / [M2-4].
// Same forms the window hides from the answer (CITATION in chat.js), so a
// citation the user doesn't see is still counted.
const CITATION_RE = /\[M\d+(?:\s*[,–-]\s*M?\d+)*\]/g;

/** "…as decided [M1, M3–M4]." → Set {'M1', 'M3', 'M4'} */
function citedRefs(text) {
  const refs = new Set();
  for (const [group] of String(text || '').matchAll(CITATION_RE)) {
    const parts = group.slice(1, -1).split(/\s*(,|[–-])\s*/);
    let prev = null;
    for (let i = 0; i < parts.length; i += 2) {
      const n = Number(parts[i].replace(/^M/, ''));
      if (parts[i - 1] && parts[i - 1] !== ',' && prev !== null && n > prev && n - prev <= 50) {
        for (let k = prev + 1; k < n; k++) refs.add(`M${k}`);
      }
      refs.add(`M${n}`);
      prev = n;
    }
  }
  return refs;
}

function isContinuationRequest(userText, history) {
  if (!CONTINUE_TRIGGERS.test(String(userText || '').trim())) return false;
  const lastAssistant = [...(history || [])].reverse().find((m) => m.role === 'assistant');
  return Boolean(lastAssistant && looksCutOff(lastAssistant.text));
}

function registerIpcHandlers() {

  // Session Resource handlers
  ipcMain.handle('resource:list', async (event, sessionId) => {
    try {
      return { success: true, resources: store.getSessionResources(sessionId) };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Parse + store entirely in the main process, from a file path. Only lightweight
  // metadata goes back to the renderer (previously the whole extracted text made a
  // round trip main → renderer → main).
  ipcMain.handle('resource:add', async (event, sessionId, filePath) => {
    try {
      const parsed = await parseDocumentFile(filePath);
      if (!parsed.success) return { success: false, error: parsed.error };
      const { resource, reused } = store.addSessionResource(sessionId, parsed);
      if (!reused) indexInBackground(sessionId, resource);
      return { success: true, resource, reused, warning: parsed.warning || null };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('resource:remove', async (event, sessionId, resourceId) => {
    try {
      store.removeSessionResource(sessionId, resourceId);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Workspace handlers
  ipcMain.handle('workspace:select', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: 'Select Workspace Folder',
        properties: ['openDirectory']
      });
      if (!result.canceled && result.filePaths.length > 0) {
        activeWorkspacePath = result.filePaths[0];
        return { success: true, workspacePath: activeWorkspacePath };
      }
      return { success: false, canceled: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('workspace:get', async () => {
    return { success: true, workspacePath: activeWorkspacePath };
  });

  ipcMain.handle('workspace:clear', async () => {
    activeWorkspacePath = null;
    return { success: true };
  });

  // Tool Permission Response listener from Renderer UI
  ipcMain.on('tool:permission-response', (event, { requestId, approved }) => {
    const resolver = pendingPermissions.get(requestId);
    if (resolver) resolver(Boolean(approved)); // removes itself from pendingPermissions
  });

  ipcMain.handle('ollama:check', async () => {
    const running = await ollama.isOllamaRunning();
    if (!running) return { running: false, chatInstalled: false, embedInstalled: false, allInstalled: false };
    const status = await ollama.checkAllModels();
    return { running: true, ...status };
  });

  ipcMain.handle('app:version', () => app.getVersion());
  // Memory and graphics card, to show which local models fit this computer
  // …and the running Ollama's context cache (compact = 8-bit), which changes what fits
  ipcMain.handle('system:hardware', () => getHardware()
    .then((h) => (h ? { ...h, kvCache: ollamaConfig.currentCacheType() || 'f16' } : null))
    .catch(() => null));

  // Compact chat memory (ollama-config.js): on/off, saved for Ollama, which is restarted to apply it
  ipcMain.handle('ollama:memory-status', async () => {
    try { return { success: true, ...(await ollamaConfig.status()) }; }
    catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('ollama:set-compact', async (event, on) => {
    // Restarting Ollama would break a download or an answer being written
    const busy = downloads.closeWarning();
    if (busy) return { success: false, error: `${busy.message}. Try again when it has finished.` };
    if (activeRuns.size) return { success: false, error: 'Wait until the answer being written is finished (or stop it).' };
    try {
      const status = await ollamaConfig.setCompact(Boolean(on), { findOllama: ollamaInstaller.findOllama, isRunning: ollama.isOllamaRunning });
      ollama.forgetModelProfiles(); // context sizes follow the new cache
      return { success: true, ...status };
    } catch (err) {
      return { success: false, error: err.message, ...(await ollamaConfig.status().catch(() => ({}))) };
    }
  });

  // Your memory in other AI apps: Athar as an MCP server ("Athar --mcp")
  const mcpLaunch = () => mcpConnect.launchCommand({ execPath: process.execPath, isPackaged: app.isPackaged, appPath: app.getAppPath() });
  const mcpStatus = (desktop) => ({
    success: true,
    desktop: desktop || mcpConnect.desktopStatus(mcpLaunch()),
    claudeCode: mcpConnect.claudeCodeCommand(mcpLaunch())
  });
  ipcMain.handle('mcp:status', () => {
    try { return mcpStatus(); } catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('mcp:connect-desktop', () => {
    try { return mcpStatus(mcpConnect.connectDesktop(mcpLaunch())); } catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('mcp:disconnect-desktop', () => {
    try { return mcpStatus(mcpConnect.disconnectDesktop(mcpLaunch())); } catch (err) { return { success: false, error: err.message }; }
  });


  // License, privacy policy, open-source notices and the export guide shipped with the app (these files only)
  const APP_DOCUMENTS = { license: 'LICENSE.txt', privacy: 'PRIVACY.md', notices: 'THIRD-PARTY-NOTICES.txt', 'export-guide': 'src/renderer/export-guide.md' };
  ipcMain.handle('app:document', (event, name) => {
    const file = APP_DOCUMENTS[name];
    if (!file) return { success: false, error: 'Unknown document.' };
    try { return { success: true, text: require('fs').readFileSync(path.join(__dirname, '..', '..', file), 'utf8') }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  // Setup for people without Ollama: find it, start it, or install it
  ipcMain.handle('ollama:find', async () => {
    const exe = await ollamaInstaller.findOllama();
    const canInstall = ollamaInstaller.canInstall();
    return { installed: !!exe, canInstall, size: !exe && canInstall ? await ollamaInstaller.installerSize() : null };
  });

  ipcMain.handle('ollama:start', async () => {
    try { await ollamaInstaller.startOllama(); return { success: true }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('ollama:install', async (event) => {
    downloads.start('ollama', { kind: 'ollama', label: 'Ollama' }); // closing the app now asks first
    try {
      await ollamaInstaller.installOllama((progress) => {
        downloads.update('ollama', {
          phase: progress.phase,
          percent: progress.phase === 'download' && progress.total ? Math.round((progress.received / progress.total) * 100) : 0
        });
        if (!event.sender.isDestroyed()) event.sender.send('ollama:install-progress', progress);
      });
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message, cancelled: !!err.cancelled };
    } finally {
      downloads.end('ollama');
    }
  });

  ipcMain.handle('ollama:install-cancel', () => { ollamaInstaller.cancelInstall(); return { success: true }; });

  ipcMain.handle('ollama:open-download-page', () => shell.openExternal(ollamaInstaller.DOWNLOAD_PAGE));

  // ── Cloud models: Gemini, ChatGPT, Claude (the user's own API keys) ──
  // The key goes main-ward only: the window learns whether one is set, never the key.
  // The keys go main-ward only: the window learns whether one is set, never the key.
  ipcMain.handle('cloud:status', () => cloud.status());
  ipcMain.handle('cloud:set-key', async (event, provider, key) => {
    try {
      await cloud.setKey(provider, key);
      return { success: true, providers: await cloud.status() };
    } catch (err) {
      return { success: false, error: err.message, providers: await cloud.status() };
    }
  });
  ipcMain.handle('cloud:clear-key', async (event, provider) => { cloud.clearKey(provider); return { success: true, providers: await cloud.status() }; });

  // Whether a model may search the web (with Search on): capable local models (14B+) and cloud models
  ipcMain.handle('model:can-search', async (event, modelName) => {
    try { return { success: true, canSearch: await ollama.modelCanSearch(modelName) }; } catch { return { success: true, canSearch: false }; }
  });

  ipcMain.handle('ollama:list-models', async () => {
    try { return { success: true, models: await ollama.listModels() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('ollama:pull-model', async (event, modelName) => {
    // Remembered until it finishes, so an interrupted download can be continued next time
    downloads.addPending(modelName);
    downloads.start(`model:${modelName}`, { kind: 'model', label: modelName });
    try {
      await ollama.pullModel(modelName, (status) => {
        if (status.total && status.completed) downloads.update(`model:${modelName}`, { percent: Math.round((status.completed / status.total) * 100) });
        if (!event.sender.isDestroyed()) event.sender.send('ollama:pull-progress', { model: modelName, ...status });
      });
      downloads.removePending(modelName);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    } finally {
      downloads.end(`model:${modelName}`);
    }
  });

  // Model downloads that didn't finish last time (e.g. the app was closed) and aren't installed
  ipcMain.handle('downloads:pending', async () => {
    const pending = downloads.readPending();
    if (pending.length === 0) return { success: true, models: [] };
    try {
      const installed = await ollama.listModels();
      const isInstalled = (name) => installed.some((m) => m.name === name || m.name === `${name}:latest`);
      for (const name of pending.filter(isInstalled)) downloads.removePending(name); // finished some other way
      return { success: true, models: pending.filter((n) => !isInstalled(n)) };
    } catch {
      return { success: true, models: pending }; // Ollama not reachable: can't tell yet
    }
  });
  ipcMain.handle('downloads:discard', (event, modelName) => { downloads.removePending(String(modelName)); return { success: true }; });

  ipcMain.handle('ollama:delete-model', async (event, modelName) => {
    try {
      await ollama.deleteModel(modelName);
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });

  // ─── Memory (imported + in-app conversation history) ───────────────────────
  // The main process owns the memory: exports are parsed and indexed here, and
  // only small results cross IPC (previously every thread WITH its embedding
  // was sent to the renderer and back on every single message).
  const memory = getMemory();
  ollama.setMemorySearch((query, opts) => memory.search(query, opts));
  memory.on('progress', (stats) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('memory:progress', stats);
    }
  });
  const syncAppMemory = () => {
    try { memory.syncAppSessions(store.loadSessions()); } catch (err) { console.warn('Memory sync failed:', err.message); }
  };
  // Load the index + pick up in-app chats shortly after startup (not blocking window creation).
  setTimeout(syncAppMemory, 800);

  // Live sync from coding agents' session logs (off until the user turns a source on)
  const broadcast = (channel, payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload);
    }
  };
  const liveSync = new LiveSync({ memory, statePath: path.join(app.getPath('userData'), 'sync.json') });
  liveSync.on('status', (status) => broadcast('sync:status', status));
  liveSync.on('synced', (result) => broadcast('sync:synced', result));
  setTimeout(() => liveSync.start(), 1500);

  ipcMain.handle('sync:status', () => {
    try { return { success: true, ...liveSync.status() }; }
    catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('sync:set', (event, source, on) => {
    try { return { success: true, ...liveSync.setEnabled(String(source), Boolean(on)) }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  // Wrapped: the year in numbers, computed here from the memory
  ipcMain.handle('wrapped:get', (event, year) => {
    try { return { success: true, ...computeWrapped(memory.allThreads(), { year: Number(year) || null }) }; }
    catch (err) { return { success: false, error: err.message }; }
  });
  // The share image the window drew: saved where the user chooses, or copied
  const pngFrom = (dataUrl) => {
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
    if (!m || m[1].length > 20 * 1024 * 1024) throw new Error('Not a PNG image.');
    return Buffer.from(m[1], 'base64');
  };
  ipcMain.handle('wrapped:save-image', async (event, dataUrl, year) => {
    try {
      const png = pngFrom(dataUrl);
      const win = BrowserWindow.fromWebContents(event.sender);
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Save your Wrapped image',
        defaultPath: path.join(app.getPath('pictures'), `${`Athar Wrapped ${Number(year) || ''}`.trim()}.png`),
        filters: [{ name: 'PNG image', extensions: ['png'] }]
      });
      if (canceled || !filePath) return { success: false, canceled: true };
      require('fs').writeFileSync(filePath, png);
      return { success: true, filePath };
    } catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('wrapped:copy-image', (event, dataUrl) => {
    try {
      clipboard.writeImage(nativeImage.createFromBuffer(pngFrom(dataUrl)));
      return { success: true };
    } catch (err) { return { success: false, error: err.message }; }
  });
  ipcMain.handle('wrapped:show-file', (event, filePath) => {
    if (typeof filePath === 'string' && filePath.toLowerCase().endsWith('.png')) shell.showItemInFolder(filePath);
    return { success: true };
  });

  ipcMain.handle('memory:import', async (event, filePath) => {
    try {
      const threads = parseAnyExport(filePath);
      if (threads.length === 0) return { success: false, error: 'No conversations found in this file.' };
      const source = threads[0].source || 'unknown';
      const result = memory.importThreads(threads, source);
      return { success: true, ...result, skippedEmpty: threads.skippedEmpty || 0 };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('memory:stats', async () => {
    try { return { success: true, ...memory.stats() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('memory:list', async (event, filter = {}) => {
    try { return { success: true, ...memory.listThreads(filter) }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('memory:get', async (event, threadId) => {
    try {
      const thread = memory.getThread(threadId);
      return thread ? { success: true, thread } : { success: false, error: 'Conversation not found.' };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('memory:search', async (event, query, filter = {}) => {
    try {
      const opts = { limit: filter.limit || 30 };
      if (filter.source) opts.sources = [filter.source];
      const { passages, note, hints } = await memory.search(String(query || ''), opts);
      return {
        success: true,
        passages,
        note,
        understood: {
          dates: hints.dateRange && !hints.dateRange.soft ? hints.dateRange.label : null,
          sources: hints.sources,
          // topic words only (hint phrases and question words removed) — used for highlighting
          terms: [...new Set(tokenize(hints.text || String(query || '')))]
        }
      };
    } catch (err) { return { success: false, error: err.message }; }
  });

  // "Ask about this conversation": attach a past conversation to a chat as a
  // text resource, so the model can read/search all of it with read_chat_resource.
  ipcMain.handle('memory:attach-to-chat', async (event, sessionId, threadId) => {
    try {
      const thread = memory.getThread(threadId);
      if (!thread) return { success: false, error: 'Conversation not found.' };
      const date = thread.createTime ? new Date(thread.createTime * 1000).toISOString().slice(0, 10) : 'unknown date';
      const text = `# ${thread.title}\n\nPast conversation from ${thread.sourceName} · ${date}\n\n` +
        thread.messages.map((m) => `**${m.role === 'user' ? 'User' : 'Assistant'}:** ${m.text}`).join('\n\n');
      const safeTitle = thread.title.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60) || 'Conversation';
      const parsed = parseTextContent(`${safeTitle} (${thread.sourceName}).md`, text);
      const { resource, reused } = store.addSessionResource(sessionId, parsed);
      if (!reused) indexInBackground(sessionId, resource);
      return { success: true, resource: { ...resource, reused } };
    } catch (err) { return { success: false, error: err.message }; }
  });

  // Chosen conversations: imported ones leave the memory (a later import brings them back);
  // chats made in Athar are deleted, as from the chat list
  ipcMain.handle('memory:delete-threads', async (event, ids) => {
    try {
      const list = Array.isArray(ids) ? ids.map(String) : [];
      const appIds = new Set(store.loadSessions().map((s) => s.id));
      const chats = list.filter((id) => appIds.has(id));
      for (const id of chats) store.deleteSession(id);
      if (chats.length) syncAppMemory();
      const imported = list.filter((id) => !appIds.has(id));
      liveSync.markDeleted(imported); // a synced session stays deleted until it continues
      return { success: true, removed: memory.deleteThreads(imported), chatsDeleted: chats.length };
    } catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('memory:clear-imported', async () => {
    try { liveSync.forgetAll(); return { success: true, removed: memory.clearImported() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('memory:delete-source', async (event, source) => {
    try { liveSync.forgetSource(source); return { success: true, removed: memory.deleteSource(source) }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  // Chat sessions
  ipcMain.handle('chat:list', async () => {
    try { return { success: true, sessions: store.loadSessions() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('chat:create', async () => {
    try { return { success: true, session: store.createSession() }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('chat:get', async (event, id) => {
    try { return { success: true, session: store.getSession(id, { withImages: true }) }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('chat:delete', async (event, id) => {
    try { store.deleteSession(id); syncAppMemory(); return { success: true }; }
    catch (err) { return { success: false, error: err.message }; }
  });

  ipcMain.handle('chat:stop', (event, sessionId) => {
    const controller = activeRuns.get(sessionId);
    if (controller) controller.abort();
    return { success: Boolean(controller) };
  });

  ipcMain.handle('chat:send', async (event, sessionId, userText, modelName, images = [], documents = [], options = {}) => {
    // Background memory indexing competes with the chat model for the GPU —
    // pause it while answering, resume (and index this chat) afterwards.
    memory.pause();
    try {
      const session = store.getSession(sessionId);
      const conversationHistory = session ? session.messages : [];

      const isContinuation = isContinuationRequest(userText, conversationHistory);

      let effectiveUserText = userText;

      // Attachment-only message: give the model an actual request to act on
      if (!userText.trim() && documents && documents.length > 0) {
        effectiveUserText = `I attached: ${documents.map((d) => d.name).join(', ')}. ` +
          `Read ${documents.length > 1 ? 'them' : 'it'} and give me a clear summary of what ${documents.length > 1 ? 'they contain' : 'it contains'}.`;
      }

      if (isContinuation) {
        const lastAssistant = [...conversationHistory].reverse().find((m) => m.role === 'assistant');
        if (lastAssistant && lastAssistant.text) {
          effectiveUserText =
            `Please continue exactly from where you left off. ` +
            `Your previous response ended with:\n\n${lastAssistant.text.slice(-500)}\n\n` +
            `Continue from there without repeating anything already written.`;
        }
      }

      store.appendMessage(sessionId, 'user', userText, images, documents);

      // Fetch full active chat history (prior turns + new user message), with
      // image data: a vision model needs the images from earlier turns too.
      const currentSession = store.getSession(sessionId, { withImages: true });
      const activeHistory = currentSession ? currentSession.messages : [];

      const chosenModel = modelName || ollama.DEFAULT_MODEL;
      const effectiveWorkspace = activeWorkspacePath;

      // Memory search: passages from past conversations (imported and in-app,
      // except this chat) relevant to THIS message. The relevance gate means
      // unrelated questions get no memories at all.
      let memoryResult = { passages: [], note: null };
      const memoryQuery = isContinuation ? null : buildMemoryQuery(userText, conversationHistory);
      if (memoryQuery) {
        try {
          // A cloud model's large context takes more past-chat excerpts (still only relevant ones)
          memoryResult = await memory.search(memoryQuery, { excludeThreadIds: [sessionId], limit: cloud.isCloudModel(chosenModel) ? 15 : 6 });
        } catch (err) {
          console.warn('Memory search failed:', err.message);
        }
      }

      const memorySources = memoryResult.passages.map((p, i) => ({
        ref: `M${i + 1}`,
        threadId: p.threadId,
        title: p.title,
        source: p.source,
        sourceName: p.sourceName,
        date: p.date,
        msgStart: p.msgStart,
        score: p.score
      }));

      // Every update says which chat it's for: the answer keeps being written (and
      // shown again) when the user switches to another chat and comes back.
      const send = (channel, payload) => { if (!event.sender.isDestroyed()) event.sender.send(channel, { sessionId, ...payload }); };
      // Emit sources BEFORE generation so the UI can show them alongside the response
      if (memorySources.length > 0) send('chat:sources', { sources: memorySources });
      const controller = new AbortController();
      activeRuns.set(sessionId, controller);
      const steps = []; // the "Thought process" steps, saved with the answer
      let webSources = []; // the web pages the answer may cite as [1], [2]…

      // Mirrors what the renderer is showing: tokens append, a `reset` status
      // clears (a new agent step started, so the earlier text wasn't the answer).
      // Only used as a fallback if generate() somehow returns nothing.
      let visibleReply = '';

      // Asks the user in the window. Answered "no" (and the prompt closed) when they
      // press Stop or don't answer within 5 minutes: before, Stop left the prompt up
      // and the answer waiting until the timeout.
      const onRequestPermission = ({ toolName, args }) => {
        if (controller.signal.aborted) return Promise.resolve(false);
        return new Promise((resolve) => {
          const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const finish = (approved, { closePrompt = false } = {}) => {
            if (!pendingPermissions.has(requestId)) return;
            pendingPermissions.delete(requestId);
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', onStop);
            if (closePrompt && !event.sender.isDestroyed()) event.sender.send('tool:permission-cancel', { requestId });
            resolve(approved);
          };
          const onStop = () => finish(false, { closePrompt: true });
          const timer = setTimeout(onStop, 5 * 60 * 1000);
          controller.signal.addEventListener('abort', onStop, { once: true });
          pendingPermissions.set(requestId, (approved) => finish(approved));

          event.sender.send('tool:permission-request', {
            requestId,
            toolName,
            args,
            workspaceDir: effectiveWorkspace
          });
        });
      };

      let finalText = '';
      try {
        finalText = await ollama.generate(
          effectiveUserText,
          memoryResult,
          activeHistory,
          chosenModel,
          (token) => {
            visibleReply += token;
            send('chat:token', { token });
          },
          (statusMessage) => {
            if (statusMessage && statusMessage.type === 'reset') visibleReply = '';
            else if (statusMessage && statusMessage.type === 'web-sources') webSources = statusMessage.sources || [];
            else if (statusMessage && statusMessage.type !== 'progress' && statusMessage.text) steps.push(statusMessage.text);
            send('chat:status', { status: statusMessage });
          },
          images,
          effectiveWorkspace,
          onRequestPermission,
          documents,
          sessionId,
          { searchOn: Boolean(options && options.searchOn), continuation: isContinuation, signal: controller.signal }
        );
      } catch (err) {
        if (!controller.signal.aborted) throw err;
      } finally {
        activeRuns.delete(sessionId);
      }

      // Stopped by the user: keep what was written so far
      const stopped = controller.signal.aborted;
      if (stopped) {
        const partial = visibleReply.trim() || (typeof finalText === 'string' ? finalText.trim() : '');
        finalText = partial ? `${partial}\n\n_Stopped._` : '_Stopped before answering._';
        steps.push('Stopped by you.');
      }

      // generate()'s return value is the authoritative answer: it includes
      // things that are never streamed as tokens (the no-tools fallback reply,
      // backend error messages, recovered tool-call results, the "change may
      // not have been saved" warning) and excludes intermediate step text.
      // The same text is saved AND returned for the renderer to display, so
      // what's stored always matches what the user saw.
      const reply = (typeof finalText === 'string' && finalText.trim())
        ? finalText
        : (visibleReply.trim() ? visibleReply : '(no response)');

      // Remember which memories were offered and which the answer actually
      // cited ([M1]…), so the source chips survive reopening the chat.
      const cited = citedRefs(reply);
      const sources = memorySources.map((s) => ({ ...s, cited: cited.has(s.ref) }));
      store.appendMessage(sessionId, 'assistant', reply, [], [], { sources, steps, stopped, webSources });

      const updated = store.getSession(sessionId);
      event.sender.send('chat:session-updated', { id: sessionId, title: updated.title });

      return { success: true, reply, sources, steps, stopped, webSources };
    } catch (err) {
      console.error('chat:send error:', err);
      return { success: false, error: err.message };
    } finally {
      syncAppMemory(); // this chat becomes searchable from other chats
      memory.resume();
    }
  });
}

module.exports = {
  registerIpcHandlers,
  // exported for tests
  _internals: { isContinuationRequest, looksCutOff, buildMemoryQuery, citedRefs }
};