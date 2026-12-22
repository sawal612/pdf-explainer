const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { getConfig } = require('./config');
const { askAboutPage, extractKeyPoints } = require('./providers/geminiProvider');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 680,
    minHeight: 440,
    title: 'PDF Study Assistant',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('dialog:open-pdf', async () => {
  if (!mainWindow) {
    return null;
  }

  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open PDF',
    properties: ['openFile'],
    filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const filePath = result.filePaths[0];
  const buffer = await fs.promises.readFile(filePath);

  return {
    fileName: path.basename(filePath),
    data: new Uint8Array(buffer),
  };
});

ipcMain.handle('window:set-always-on-top', (event, enabled) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) {
    return false;
  }
  win.setAlwaysOnTop(Boolean(enabled));
  return win.isAlwaysOnTop();
});

ipcMain.handle('window:get-always-on-top', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? win.isAlwaysOnTop() : false;
});

ipcMain.handle('ai:get-status', () => {
  const config = getConfig();
  return {
    hasApiKey: Boolean(config.getGeminiApiKey()),
    model: config.geminiModel,
  };
});

ipcMain.handle('ai:ask-page', async (_event, payload) => {
  try {
    const result = await askAboutPage(payload || {});
    return {
      ok: true,
      answer: result.answer,
      model: result.model,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || 'Failed to get a response from Gemini.',
      code: error?.name === 'MissingApiKeyError' ? 'MISSING_API_KEY' : 'PROVIDER_ERROR',
    };
  }
});

ipcMain.handle('ai:highlight-key-points', async (_event, payload) => {
  try {
    const result = await extractKeyPoints(payload || {});
    return {
      ok: true,
      quotes: result.quotes,
      model: result.model,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || 'Failed to extract key points from Gemini.',
      code: error?.name === 'MissingApiKeyError' ? 'MISSING_API_KEY' : 'PROVIDER_ERROR',
    };
  }
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

