const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { getConfig } = require('./config');
const {
  askAboutPage,
  extractKeyPoints,
  generateMermaidDiagram,
} = require('./providers/geminiProvider');

let mainWindow = null;
let originalPdfPath = null;
let workingCopyPath = null;

async function resolveWorkingCopyPath(origPath) {
  const parsed = path.parse(origPath);
  let candidate = path.join(parsed.dir, `${parsed.name}-study-copy${parsed.ext || '.pdf'}`);
  let counter = 2;

  while (candidate === origPath || fs.existsSync(candidate)) {
    candidate = path.join(
      parsed.dir,
      `${parsed.name}-study-copy-${counter}${parsed.ext || '.pdf'}`
    );
    counter += 1;
  }

  return candidate;
}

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
  originalPdfPath = filePath;
  workingCopyPath = null;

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

ipcMain.handle('ai:generate-diagram', async (_event, payload) => {
  try {
    const result = await generateMermaidDiagram(payload || {});
    return {
      ok: true,
      mermaidCode: result.mermaidCode,
      model: result.model,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || 'Failed to generate Mermaid diagram.',
      code: error?.name === 'MissingApiKeyError' ? 'MISSING_API_KEY' : 'PROVIDER_ERROR',
    };
  }
});

ipcMain.handle('pdf:insert-diagram-page', async (_event, { sourcePageNumber, pngBase64 } = {}) => {
  try {
    const sourcePath = workingCopyPath || originalPdfPath;
    if (!sourcePath) {
      return { ok: false, error: 'No PDF is currently open.' };
    }
    if (!pngBase64) {
      return { ok: false, error: 'Missing diagram PNG data.' };
    }

    const existingBytes = await fs.promises.readFile(sourcePath);
    const pdfDoc = await PDFDocument.load(existingBytes);
    const pageCount = pdfDoc.getPageCount();
    const pageNum = Math.max(1, Math.min(pageCount, Number(sourcePageNumber) || 1));
    const sourceIndex = pageNum - 1;

    const { width: pageWidth, height: pageHeight } = pdfDoc.getPage(sourceIndex).getSize();
    const insertIndex = sourceIndex + 1;
    const newPage = pdfDoc.insertPage(insertIndex, [pageWidth, pageHeight]);

    const margin = 40;
    const titleFontSize = 16;
    const titleAreaHeight = 32;
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    newPage.drawText(`Diagram from Page ${pageNum}`, {
      x: margin,
      y: pageHeight - margin - titleFontSize,
      size: titleFontSize,
      font,
      color: rgb(0.12, 0.16, 0.23),
    });

    const pngImage = await pdfDoc.embedPng(Buffer.from(pngBase64, 'base64'));
    const availW = Math.max(50, pageWidth - margin * 2);
    const availH = Math.max(50, pageHeight - margin * 2 - titleAreaHeight);
    const fitScale = Math.min(availW / pngImage.width, availH / pngImage.height);
    const drawW = pngImage.width * fitScale;
    const drawH = pngImage.height * fitScale;

    const drawX = margin + (availW - drawW) / 2;
    const drawY = margin + (availH - drawH) / 2;

    newPage.drawImage(pngImage, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });

    const savedBytes = await pdfDoc.save();

    if (!workingCopyPath) {
      workingCopyPath = await resolveWorkingCopyPath(originalPdfPath);
    }
    if (workingCopyPath === originalPdfPath) {
      throw new Error('Refusing to overwrite the original PDF file.');
    }

    await fs.promises.writeFile(workingCopyPath, savedBytes);

    return {
      ok: true,
      data: new Uint8Array(savedBytes),
      insertedPageNumber: insertIndex + 1,
      fileName: path.basename(workingCopyPath),
      copyPath: workingCopyPath,
    };
  } catch (error) {
    return {
      ok: false,
      error: error?.message || 'Failed to insert diagram page into PDF.',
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

