const { GoogleGenAI, Type } = require('@google/genai');
const { getConfig } = require('../config');

class MissingApiKeyError extends Error {
  constructor() {
    super(
      'GEMINI_API_KEY is missing. Add GEMINI_API_KEY=your_key to a local .env file in the project root and restart the app.'
    );
    this.name = 'MissingApiKeyError';
  }
}

/**
 * Replaceable AI provider for answering questions about the currently viewed PDF page.
 */
async function askAboutPage({
  question,
  pageNumber,
  pageText,
  pageImageBase64,
  pageImageMimeType = 'image/png',
}) {
  const config = getConfig();
  const apiKey = config.getGeminiApiKey();

  if (!apiKey) {
    throw new MissingApiKeyError();
  }

  const trimmedQuestion = (question || '').trim();
  if (!trimmedQuestion) {
    throw new Error('Please enter a question about the current page.');
  }

  const ai = new GoogleGenAI({ apiKey });

  const normalizedText = (pageText || '').trim();
  const promptText = [
    'You are a concise, accurate PDF study assistant.',
    `Answer the user's question using ONLY the attached PDF page image (page ${pageNumber || '?'}) and its extracted text below.`,
    'If the answer is not visible on this page, say so clearly.',
    '',
    'Extracted page text:',
    normalizedText || '(No selectable text was extracted from this page; rely on the page image.)',
    '',
    `User question: ${trimmedQuestion}`,
  ].join('\n');

  const contents = [{ text: promptText }];
  if (pageImageBase64) {
    contents.push({
      inlineData: {
        mimeType: pageImageMimeType,
        data: pageImageBase64,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: config.geminiModel,
    contents,
  });

  const answer = (response.text || '').trim();
  if (!answer) {
    throw new Error('Gemini returned an empty response.');
  }

  return {
    answer,
    model: config.geminiModel,
  };
}

/**
 * Ask Gemini for a JSON list of verbatim key-point quotes from the current page.
 */
async function extractKeyPoints({
  pageNumber,
  pageText,
  pageImageBase64,
  pageImageMimeType = 'image/png',
}) {
  const config = getConfig();
  const apiKey = config.getGeminiApiKey();

  if (!apiKey) {
    throw new MissingApiKeyError();
  }

  const normalizedText = (pageText || '').trim();
  if (!normalizedText) {
    throw new Error('This page has no selectable text to highlight.');
  }

  const ai = new GoogleGenAI({ apiKey });

  const promptText = [
    `You are a PDF study assistant analyzing page ${pageNumber || '?'}.`,
    'Identify 3 to 6 of the most important key points on this page.',
    'Return ONLY a JSON object with a "quotes" array of exact verbatim substrings copied from the extracted page text below.',
    'Rules:',
    '- Each quote MUST appear verbatim in the extracted page text (do not paraphrase, summarize, or alter wording).',
    '- Keep each quote concise (one sentence or key phrase).',
    '',
    'Extracted page text:',
    normalizedText,
  ].join('\n');

  const contents = [{ text: promptText }];
  if (pageImageBase64) {
    contents.push({
      inlineData: {
        mimeType: pageImageMimeType,
        data: pageImageBase64,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: config.geminiModel,
    contents,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          quotes: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['quotes'],
      },
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for key points.');
  }

  const quotes = Array.isArray(parsed?.quotes)
    ? parsed.quotes.map((q) => (typeof q === 'string' ? q.trim() : '')).filter(Boolean)
    : [];

  return {
    quotes,
    model: config.geminiModel,
  };
}

function stripMermaidFences(text) {
  return String(text || '')
    .trim()
    .replace(/^```(?:mermaid)?\s*\r?\n?/i, '')
    .replace(/\r?\n?```\s*$/i, '')
    .trim();
}

/**
 * Ask Gemini for Mermaid diagram code describing content on the current page,
 * or ask it to fix previously generated Mermaid code given a parse/render error.
 */
async function generateMermaidDiagram({
  question,
  pageNumber,
  pageText,
  pageImageBase64,
  pageImageMimeType = 'image/png',
  previousCode = '',
  parseError = '',
}) {
  const config = getConfig();
  const apiKey = config.getGeminiApiKey();

  if (!apiKey) {
    throw new MissingApiKeyError();
  }

  const trimmedQuestion = (question || '').trim() || 'Create a clear diagram of the main process or concepts on this page.';
  const normalizedText = (pageText || '').trim();
  const isRetry = Boolean(previousCode && parseError);

  const ai = new GoogleGenAI({ apiKey });

  const promptLines = [
    `You are a PDF study assistant creating a Mermaid diagram for page ${pageNumber || '?'}.`,
    'Return ONLY a JSON object with a "mermaidCode" string containing valid Mermaid syntax.',
    'Rules:',
    '- Do NOT wrap the Mermaid code in markdown fences (no ```mermaid).',
    '- Use standard Mermaid diagram types (flowchart TD, flowchart LR, sequenceDiagram, stateDiagram-v2, classDiagram).',
    '- Quote node labels that contain parentheses, brackets, colons, or special characters, e.g. A["Step (1)"].',
    '- Base the diagram strictly on the attached page image and extracted text.',
    '',
    'Extracted page text:',
    normalizedText || '(No selectable text was extracted from this page; rely on the page image.)',
    '',
    `User request: ${trimmedQuestion}`,
  ];

  if (isRetry) {
    promptLines.push(
      '',
      'The previous Mermaid code failed to parse/render with this error:',
      parseError,
      '',
      'Invalid Mermaid code:',
      previousCode,
      '',
      'Fix the syntax error and return valid Mermaid code in "mermaidCode".'
    );
  }

  const contents = [{ text: promptLines.join('\n') }];
  if (pageImageBase64) {
    contents.push({
      inlineData: {
        mimeType: pageImageMimeType,
        data: pageImageBase64,
      },
    });
  }

  const response = await ai.models.generateContent({
    model: config.geminiModel,
    contents,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          mermaidCode: { type: Type.STRING },
        },
        required: ['mermaidCode'],
      },
    },
  });

  const rawText = (response.text || '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Gemini returned invalid JSON for the Mermaid diagram.');
  }

  const mermaidCode = stripMermaidFences(parsed?.mermaidCode);
  if (!mermaidCode) {
    throw new Error('Gemini returned empty Mermaid code.');
  }

  return {
    mermaidCode,
    model: config.geminiModel,
  };
}

module.exports = {
  MissingApiKeyError,
  askAboutPage,
  extractKeyPoints,
  generateMermaidDiagram,
};

