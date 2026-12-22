import * as pdfjsLib from '../node_modules/pdfjs-dist/build/pdf.mjs';
import mermaid from '../node_modules/mermaid/dist/mermaid.esm.min.mjs';
import { matchQuotesToRects } from './highlightMatcher.mjs';

mermaid.initialize({
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'default',
  htmlLabels: false,
  flowchart: { htmlLabels: false },
});

pdfjsLib.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.mjs';

const MIN_SCALE = 0.5;
const MAX_SCALE = 3.0;
const SCALE_STEP = 0.25;

const openPdfBtn = document.getElementById('open-pdf-btn');
const fileNameEl = document.getElementById('file-name');
const prevPageBtn = document.getElementById('prev-page-btn');
const nextPageBtn = document.getElementById('next-page-btn');
const pageInfoEl = document.getElementById('page-info');
const zoomOutBtn = document.getElementById('zoom-out-btn');
const zoomInBtn = document.getElementById('zoom-in-btn');
const zoomResetBtn = document.getElementById('zoom-reset-btn');
const zoomLevelEl = document.getElementById('zoom-level');
const alwaysOnTopBtn = document.getElementById('always-on-top-btn');
const emptyStateEl = document.getElementById('empty-state');
const pageWrapperEl = document.getElementById('page-wrapper');
const canvasEl = document.getElementById('pdf-canvas');
const highlightLayerEl = document.getElementById('highlight-layer');
const textLayerEl = document.getElementById('text-layer');
const highlightBtn = document.getElementById('highlight-btn');
const highlightsSectionEl = document.getElementById('highlights-section');
const highlightsCountEl = document.getElementById('highlights-count');
const clearHighlightsBtn = document.getElementById('clear-highlights-btn');
const highlightsListEl = document.getElementById('highlights-list');
const modelBadgeEl = document.getElementById('model-badge');
const apiKeyWarningEl = document.getElementById('api-key-warning');
const chatMessagesEl = document.getElementById('chat-messages');
const chatFormEl = document.getElementById('chat-form');
const questionInputEl = document.getElementById('question-input');
const askBtn = document.getElementById('ask-btn');
const diagramBtn = document.getElementById('diagram-btn');

const state = {
  pdfDoc: null,
  currentPage: 1,
  totalPages: 0,
  scale: 1.25,
  renderGeneration: 0,
  activeRenderTask: null,
  activeTextLayer: null,
  currentPageText: '',
  isAsking: false,
  isHighlighting: false,
  highlightsByPage: new Map(),
  nextHighlightId: 1,
  nextDiagramId: 1,
};

function updateControls() {
  const hasDoc = Boolean(state.pdfDoc);
  prevPageBtn.disabled = !hasDoc || state.currentPage <= 1;
  nextPageBtn.disabled = !hasDoc || state.currentPage >= state.totalPages;
  zoomOutBtn.disabled = !hasDoc || state.scale <= MIN_SCALE;
  zoomInBtn.disabled = !hasDoc || state.scale >= MAX_SCALE;
  zoomResetBtn.disabled = !hasDoc || state.scale === 1.0;

  pageInfoEl.textContent = hasDoc ? `${state.currentPage} / ${state.totalPages}` : '- / -';
  zoomLevelEl.textContent = `${Math.round(state.scale * 100)}%`;

  questionInputEl.disabled = !hasDoc || state.isAsking;
  askBtn.disabled = !hasDoc || state.isAsking;
  diagramBtn.disabled = !hasDoc || state.isAsking;
  highlightBtn.disabled = !hasDoc || state.isHighlighting;
  questionInputEl.placeholder = hasDoc
    ? `Ask about page ${state.currentPage}...`
    : 'Open a PDF to ask about the current page...';
}

function updateAlwaysOnTopUI(enabled) {
  alwaysOnTopBtn.classList.toggle('active', enabled);
  alwaysOnTopBtn.setAttribute('aria-pressed', String(enabled));
  alwaysOnTopBtn.textContent = enabled ? 'Pin on Top: On' : 'Pin on Top: Off';
}

function cancelPendingRender() {
  if (state.activeRenderTask) {
    state.activeRenderTask.cancel();
    state.activeRenderTask = null;
  }
  if (state.activeTextLayer) {
    state.activeTextLayer.cancel();
    state.activeTextLayer = null;
  }
}

function extractTextFromContent(textContent) {
  if (!textContent || !Array.isArray(textContent.items)) {
    return '';
  }
  return textContent.items
    .map((item) => (item.str || '') + (item.hasEOL ? '\n' : ' '))
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function appendChatMessage(role, text, meta = '') {
  const emptyEl = chatMessagesEl.querySelector('.chat-empty');
  if (emptyEl) {
    emptyEl.remove();
  }

  const msgEl = document.createElement('div');
  msgEl.className = `chat-message ${role}`;

  if (meta) {
    const metaEl = document.createElement('span');
    metaEl.className = 'chat-message-meta';
    metaEl.textContent = meta;
    msgEl.appendChild(metaEl);
  }

  const bodyEl = document.createElement('span');
  bodyEl.textContent = text;
  msgEl.appendChild(bodyEl);

  chatMessagesEl.appendChild(msgEl);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  return msgEl;
}

function getPageHighlights(pageNum) {
  return state.highlightsByPage.get(pageNum) || [];
}

function renderHighlights() {
  highlightLayerEl.innerHTML = '';
  highlightsListEl.innerHTML = '';

  const pageHighlights = getPageHighlights(state.currentPage);
  highlightsSectionEl.classList.toggle('hidden', !state.pdfDoc || pageHighlights.length === 0);
  highlightsCountEl.textContent = `Highlights (${pageHighlights.length})`;
  clearHighlightsBtn.disabled = pageHighlights.length === 0;

  for (const item of pageHighlights) {
    for (const rect of item.rects) {
      const box = document.createElement('div');
      box.className = 'highlight-rect';
      box.style.left = `${rect.x * state.scale}px`;
      box.style.top = `${rect.y * state.scale}px`;
      box.style.width = `${rect.w * state.scale}px`;
      box.style.height = `${rect.h * state.scale}px`;
      box.dataset.highlightId = String(item.id);
      highlightLayerEl.appendChild(box);
    }

    const li = document.createElement('li');
    li.className = 'highlight-item';

    const quoteSpan = document.createElement('span');
    quoteSpan.className = 'highlight-quote';
    quoteSpan.textContent = item.quote;
    quoteSpan.title = item.quote;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'highlight-remove-btn';
    removeBtn.title = 'Remove highlight';
    removeBtn.setAttribute('aria-label', 'Remove highlight');
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => removeHighlight(state.currentPage, item.id));

    li.appendChild(quoteSpan);
    li.appendChild(removeBtn);
    highlightsListEl.appendChild(li);
  }
}

function removeHighlight(pageNum, highlightId) {
  const existing = getPageHighlights(pageNum);
  const filtered = existing.filter((h) => h.id !== highlightId);
  if (filtered.length > 0) {
    state.highlightsByPage.set(pageNum, filtered);
  } else {
    state.highlightsByPage.delete(pageNum);
  }
  if (pageNum === state.currentPage) {
    renderHighlights();
  }
}

function clearPageHighlights(pageNum) {
  state.highlightsByPage.delete(pageNum);
  if (pageNum === state.currentPage) {
    renderHighlights();
  }
}

function captureCurrentPageImageBase64() {
  const dataUrl = canvasEl.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
}

async function renderPage(pageNum) {
  if (!state.pdfDoc) {
    return;
  }

  const generation = ++state.renderGeneration;
  cancelPendingRender();

  try {
    const page = await state.pdfDoc.getPage(pageNum);
    if (generation !== state.renderGeneration) {
      return;
    }

    const viewport = page.getViewport({ scale: state.scale });
    const outputScale = window.devicePixelRatio || 1;
    const cssWidth = Math.floor(viewport.width);
    const cssHeight = Math.floor(viewport.height);

    canvasEl.width = Math.floor(viewport.width * outputScale);
    canvasEl.height = Math.floor(viewport.height * outputScale);
    canvasEl.style.width = `${cssWidth}px`;
    canvasEl.style.height = `${cssHeight}px`;

    pageWrapperEl.style.width = `${cssWidth}px`;
    pageWrapperEl.style.height = `${cssHeight}px`;

    const ctx = canvasEl.getContext('2d');
    const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
    const renderTask = page.render({
      canvasContext: ctx,
      viewport,
      transform,
    });
    state.activeRenderTask = renderTask;

    await renderTask.promise;
    if (generation !== state.renderGeneration) {
      return;
    }
    state.activeRenderTask = null;

    const textContent = await page.getTextContent();
    if (generation !== state.renderGeneration) {
      return;
    }
    state.currentPageText = extractTextFromContent(textContent);

    textLayerEl.innerHTML = '';
    textLayerEl.style.setProperty('--scale-factor', String(viewport.scale));
    textLayerEl.style.setProperty('--total-scale-factor', String(viewport.scale));
    pdfjsLib.setLayerDimensions(textLayerEl, viewport);

    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: textContent,
      container: textLayerEl,
      viewport,
    });
    state.activeTextLayer = textLayer;

    await textLayer.render();
    if (generation !== state.renderGeneration) {
      return;
    }
    state.activeTextLayer = null;
    renderHighlights();
  } catch (err) {
    if (err?.name === 'RenderingCancelledException' || err?.name === 'AbortException') {
      return;
    }
    console.error('Failed to render PDF page:', err);
  }
}

async function openPdf() {
  const result = await window.electronAPI.openPdf();
  if (!result) {
    return;
  }

  cancelPendingRender();
  if (state.pdfDoc) {
    await state.pdfDoc.destroy();
    state.pdfDoc = null;
  }

  const loadingTask = pdfjsLib.getDocument({ data: result.data });
  const pdfDoc = await loadingTask.promise;

  state.pdfDoc = pdfDoc;
  state.totalPages = pdfDoc.numPages;
  state.currentPage = 1;
  state.highlightsByPage.clear();
  renderHighlights();

  fileNameEl.textContent = result.fileName;
  fileNameEl.title = result.fileName;
  emptyStateEl.classList.add('hidden');
  pageWrapperEl.classList.remove('hidden');

  updateControls();
  await renderPage(state.currentPage);
}

function goToPage(nextPage) {
  if (!state.pdfDoc) {
    return;
  }
  const clamped = Math.max(1, Math.min(state.totalPages, nextPage));
  if (clamped === state.currentPage) {
    return;
  }
  state.currentPage = clamped;
  updateControls();
  renderPage(state.currentPage);
}

function setScale(nextScale) {
  if (!state.pdfDoc) {
    return;
  }
  const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Math.round(nextScale * 100) / 100));
  if (clamped === state.scale) {
    return;
  }
  state.scale = clamped;
  updateControls();
  renderPage(state.currentPage);
}

openPdfBtn.addEventListener('click', () => {
  openPdf().catch((err) => {
    console.error('Failed to open PDF:', err);
    appendChatMessage('error', `Failed to open PDF: ${err?.message || err}`);
  });
});

prevPageBtn.addEventListener('click', () => goToPage(state.currentPage - 1));
nextPageBtn.addEventListener('click', () => goToPage(state.currentPage + 1));

zoomOutBtn.addEventListener('click', () => setScale(state.scale - SCALE_STEP));
zoomInBtn.addEventListener('click', () => setScale(state.scale + SCALE_STEP));
zoomResetBtn.addEventListener('click', () => setScale(1.0));

alwaysOnTopBtn.addEventListener('click', async () => {
  const current = alwaysOnTopBtn.getAttribute('aria-pressed') === 'true';
  const next = await window.electronAPI.setAlwaysOnTop(!current);
  updateAlwaysOnTopUI(next);
});

function isDiagramRequest(question) {
  return /\b(diagram|flowchart|mermaid|sequence diagram|state diagram|class diagram|mindmap|visuali[sz]e)\b/i.test(
    question
  );
}

async function tryRenderMermaid(mermaidCode) {
  const diagramId = `mermaid-diagram-${state.nextDiagramId++}`;
  await mermaid.parse(mermaidCode);
  return mermaid.render(diagramId, mermaidCode);
}

async function svgToHighResPngBase64(svgString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svgEl = doc.documentElement;

  let baseWidth = 0;
  let baseHeight = 0;
  const viewBox = svgEl.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      baseWidth = parts[2];
      baseHeight = parts[3];
    }
  }

  if (!baseWidth || !baseHeight) {
    baseWidth = parseFloat(svgEl.getAttribute('width')) || 800;
    baseHeight = parseFloat(svgEl.getAttribute('height')) || 600;
  }

  svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svgEl.setAttribute('width', String(baseWidth));
  svgEl.setAttribute('height', String(baseHeight));

  const serialized = new XMLSerializer().serializeToString(svgEl);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;

  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Failed to load rendered SVG for PNG conversion.'));
    image.src = dataUrl;
  });

  const targetScale = Math.max(2, Math.min(4, Math.ceil(1800 / Math.max(baseWidth, 1))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(baseWidth * targetScale);
  canvas.height = Math.round(baseHeight * targetScale);

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const pngDataUrl = canvas.toDataURL('image/png');
  const commaIdx = pngDataUrl.indexOf(',');
  return commaIdx >= 0 ? pngDataUrl.slice(commaIdx + 1) : '';
}

async function reloadPdfAndJumpToPage(data, targetPageNumber, newFileName) {
  cancelPendingRender();
  if (state.pdfDoc) {
    await state.pdfDoc.destroy();
    state.pdfDoc = null;
  }

  const shiftedHighlights = new Map();
  for (const [pageNum, list] of state.highlightsByPage.entries()) {
    shiftedHighlights.set(pageNum >= targetPageNumber ? pageNum + 1 : pageNum, list);
  }
  state.highlightsByPage = shiftedHighlights;

  const loadingTask = pdfjsLib.getDocument({ data });
  const pdfDoc = await loadingTask.promise;

  state.pdfDoc = pdfDoc;
  state.totalPages = pdfDoc.numPages;
  state.currentPage = Math.max(1, Math.min(pdfDoc.numPages, targetPageNumber));

  if (newFileName) {
    fileNameEl.textContent = newFileName;
    fileNameEl.title = newFileName;
  }

  updateControls();
  await renderPage(state.currentPage);
}

function appendDiagramCard(svg, sourcePageNumber, insertedPageNumber, fileName, model) {
  const emptyEl = chatMessagesEl.querySelector('.chat-empty');
  if (emptyEl) {
    emptyEl.remove();
  }

  const cardEl = document.createElement('div');
  cardEl.className = 'diagram-card';

  const metaEl = document.createElement('span');
  metaEl.className = 'chat-message-meta';
  metaEl.textContent = `Source Page ${sourcePageNumber} → Inserted Page ${insertedPageNumber} · ${model}`;

  const svgWrapEl = document.createElement('div');
  svgWrapEl.className = 'diagram-svg-wrap';
  svgWrapEl.innerHTML = svg;

  const statusEl = document.createElement('span');
  statusEl.className = 'chat-message-meta';
  statusEl.textContent = `Saved in copy: ${fileName}`;

  cardEl.appendChild(metaEl);
  cardEl.appendChild(svgWrapEl);
  cardEl.appendChild(statusEl);

  chatMessagesEl.appendChild(cardEl);
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

async function runDiagramGeneration(questionText) {
  if (!state.pdfDoc || state.isAsking) {
    return;
  }

  const question =
    (questionText || '').trim() || 'Create a diagram of the process or concepts on this page.';
  const pageNumber = state.currentPage;

  appendChatMessage('user', question, `Page ${pageNumber} · Diagram`);
  questionInputEl.value = '';

  state.isAsking = true;
  updateControls();
  const loadingEl = appendChatMessage('loading', `Generating diagram for page ${pageNumber}...`);

  try {
    let pageText = state.currentPageText;
    if (!pageText) {
      const page = await state.pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pageText = extractTextFromContent(textContent);
    }

    const pageImageBase64 = captureCurrentPageImageBase64();
    const firstResponse = await window.electronAPI.generateDiagram({
      question,
      pageNumber,
      pageText,
      pageImageBase64,
      pageImageMimeType: 'image/png',
    });

    if (!firstResponse?.ok) {
      loadingEl.remove();
      if (firstResponse?.code === 'MISSING_API_KEY') {
        apiKeyWarningEl.classList.remove('hidden');
      }
      appendChatMessage('error', firstResponse?.error || 'Failed to generate diagram.');
      return;
    }

    let rendered;
    let usedModel = firstResponse.model;

    try {
      rendered = await tryRenderMermaid(firstResponse.mermaidCode);
    } catch (firstErr) {
      loadingEl.textContent = 'Mermaid syntax error — retrying once with Gemini...';

      const retryResponse = await window.electronAPI.generateDiagram({
        question,
        pageNumber,
        pageText,
        pageImageBase64,
        pageImageMimeType: 'image/png',
        previousCode: firstResponse.mermaidCode,
        parseError: firstErr?.message || String(firstErr),
      });

      if (!retryResponse?.ok) {
        loadingEl.remove();
        appendChatMessage('error', retryResponse?.error || 'Failed to fix Mermaid diagram.');
        return;
      }

      try {
        rendered = await tryRenderMermaid(retryResponse.mermaidCode);
        usedModel = retryResponse.model;
      } catch (retryErr) {
        loadingEl.remove();
        appendChatMessage(
          'error',
          `Could not render Mermaid diagram after retry: ${retryErr?.message || retryErr}`
        );
        return;
      }
    }

    loadingEl.textContent = 'Inserting diagram page into PDF copy...';
    const pngBase64 = await svgToHighResPngBase64(rendered.svg);
    const insertResult = await window.electronAPI.insertDiagramPage({
      sourcePageNumber: pageNumber,
      pngBase64,
    });

    loadingEl.remove();

    if (!insertResult?.ok) {
      appendChatMessage('error', insertResult?.error || 'Failed to insert diagram into PDF.');
      return;
    }

    await reloadPdfAndJumpToPage(
      insertResult.data,
      insertResult.insertedPageNumber,
      insertResult.fileName
    );
    appendDiagramCard(
      rendered.svg,
      pageNumber,
      insertResult.insertedPageNumber,
      insertResult.fileName,
      usedModel
    );
  } catch (err) {
    loadingEl.remove();
    appendChatMessage('error', err?.message || 'Unexpected error while generating diagram.');
  } finally {
    state.isAsking = false;
    updateControls();
    questionInputEl.focus();
  }
}

async function handleAskSubmit(event) {
  event.preventDefault();
  if (!state.pdfDoc || state.isAsking) {
    return;
  }

  const question = questionInputEl.value.trim();
  if (!question) {
    return;
  }

  if (isDiagramRequest(question)) {
    await runDiagramGeneration(question);
    return;
  }

  const pageNumber = state.currentPage;
  appendChatMessage('user', question, `Page ${pageNumber}`);
  questionInputEl.value = '';

  state.isAsking = true;
  updateControls();
  const loadingEl = appendChatMessage('loading', `Thinking about page ${pageNumber}...`);

  try {
    let pageText = state.currentPageText;
    if (!pageText) {
      const page = await state.pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pageText = extractTextFromContent(textContent);
    }

    const pageImageBase64 = captureCurrentPageImageBase64();
    const response = await window.electronAPI.askAboutPage({
      question,
      pageNumber,
      pageText,
      pageImageBase64,
      pageImageMimeType: 'image/png',
    });

    loadingEl.remove();

    if (!response?.ok) {
      if (response?.code === 'MISSING_API_KEY') {
        apiKeyWarningEl.classList.remove('hidden');
      }
      appendChatMessage('error', response?.error || 'Failed to get an answer.');
      return;
    }

    appendChatMessage('assistant', response.answer, `Page ${pageNumber} · ${response.model}`);
  } catch (err) {
    loadingEl.remove();
    appendChatMessage('error', err?.message || 'Unexpected error while asking about the page.');
  } finally {
    state.isAsking = false;
    updateControls();
    questionInputEl.focus();
  }
}

async function handleHighlightKeyPoints() {
  if (!state.pdfDoc || state.isHighlighting) {
    return;
  }

  const pageNumber = state.currentPage;
  state.isHighlighting = true;
  updateControls();
  const loadingEl = appendChatMessage('loading', `Finding key points on page ${pageNumber}...`);

  try {
    let pageText = state.currentPageText;
    if (!pageText) {
      const page = await state.pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pageText = extractTextFromContent(textContent);
    }

    const pageImageBase64 = captureCurrentPageImageBase64();
    const response = await window.electronAPI.highlightKeyPoints({
      pageNumber,
      pageText,
      pageImageBase64,
      pageImageMimeType: 'image/png',
    });

    loadingEl.remove();

    if (!response?.ok) {
      if (response?.code === 'MISSING_API_KEY') {
        apiKeyWarningEl.classList.remove('hidden');
      }
      appendChatMessage('error', response?.error || 'Failed to highlight key points.');
      return;
    }

    if (pageNumber !== state.currentPage) {
      appendChatMessage('error', `Page changed before highlights for page ${pageNumber} finished.`);
      return;
    }

    const quotes = response.quotes || [];
    if (quotes.length === 0) {
      appendChatMessage('assistant', `No key-point quotes were returned for page ${pageNumber}.`);
      return;
    }

    const { matched, unmatched } = matchQuotesToRects(
      textLayerEl,
      pageWrapperEl,
      state.scale,
      quotes
    );

    const existing = getPageHighlights(pageNumber);
    const existingQuotes = new Set(existing.map((h) => h.quote));
    const added = [];

    for (const item of matched) {
      if (!existingQuotes.has(item.quote)) {
        existingQuotes.add(item.quote);
        added.push({
          id: state.nextHighlightId++,
          quote: item.quote,
          rects: item.rects,
        });
      }
    }

    if (added.length > 0) {
      state.highlightsByPage.set(pageNumber, [...existing, ...added]);
      renderHighlights();
    }

    const summaryLines = [
      `Highlighted ${added.length} key point${added.length === 1 ? '' : 's'} on page ${pageNumber}.`,
    ];
    if (unmatched.length > 0) {
      summaryLines.push(
        `Unmatched quotes (${unmatched.length}, not guessed):`,
        ...unmatched.map((q) => `- "${q}"`)
      );
    }

    appendChatMessage(
      unmatched.length > 0 && added.length === 0 ? 'error' : 'assistant',
      summaryLines.join('\n'),
      `Page ${pageNumber} · ${response.model}`
    );
  } catch (err) {
    loadingEl.remove();
    appendChatMessage('error', err?.message || 'Unexpected error while highlighting key points.');
  } finally {
    state.isHighlighting = false;
    updateControls();
  }
}

highlightBtn.addEventListener('click', handleHighlightKeyPoints);
clearHighlightsBtn.addEventListener('click', () => clearPageHighlights(state.currentPage));

chatFormEl.addEventListener('submit', handleAskSubmit);
diagramBtn.addEventListener('click', () => runDiagramGeneration(questionInputEl.value));

questionInputEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    chatFormEl.requestSubmit();
  }
});

window.addEventListener('keydown', (event) => {
  if (!state.pdfDoc) {
    return;
  }
  const activeTag = document.activeElement?.tagName;
  if (activeTag === 'TEXTAREA' || activeTag === 'INPUT') {
    return;
  }
  if (event.key === 'ArrowLeft') {
    goToPage(state.currentPage - 1);
  } else if (event.key === 'ArrowRight') {
    goToPage(state.currentPage + 1);
  } else if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
    event.preventDefault();
    setScale(state.scale + SCALE_STEP);
  } else if ((event.ctrlKey || event.metaKey) && event.key === '-') {
    event.preventDefault();
    setScale(state.scale - SCALE_STEP);
  } else if ((event.ctrlKey || event.metaKey) && event.key === '0') {
    event.preventDefault();
    setScale(1.0);
  }
});

(async () => {
  const [initialPinned, aiStatus] = await Promise.all([
    window.electronAPI.getAlwaysOnTop(),
    window.electronAPI.getAiStatus(),
  ]);
  updateAlwaysOnTopUI(initialPinned);
  if (aiStatus) {
    modelBadgeEl.textContent = aiStatus.model;
    apiKeyWarningEl.classList.toggle('hidden', Boolean(aiStatus.hasApiKey));
  }
  updateControls();
})();

