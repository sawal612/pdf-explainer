/**
 * Normalize whitespace runs (spaces, tabs, line breaks, NBSP) to single spaces.
 */
export function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Build a normalized text index mapping each non-whitespace character
 * back to its source segment (`meta`) and character offset.
 */
export function buildTextIndex(segments) {
  const chars = [];
  const positions = [];

  for (const seg of segments) {
    const text = seg.text || '';
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (/\s/.test(ch)) {
        if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
          chars.push(' ');
          positions.push(null);
        }
      } else {
        chars.push(ch);
        positions.push({ meta: seg.meta, offset: i });
      }
    }

    // Tolerate line breaks or span boundaries that lack an explicit space character.
    if (text.length > 0 && chars.length > 0 && chars[chars.length - 1] !== ' ') {
      chars.push(' ');
      positions.push(null);
    }
  }

  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop();
    positions.pop();
  }

  return {
    normalized: chars.join(''),
    positions,
  };
}

/**
 * Find the exact start and end segment positions for a quote in a text index.
 * Returns null when no exact (case-sensitive or case-insensitive) match exists.
 */
export function findQuoteSpan(index, quote) {
  const needle = normalizeWhitespace(quote);
  if (!needle || !index || !index.normalized) {
    return null;
  }

  let matchStart = index.normalized.indexOf(needle);
  if (matchStart === -1) {
    matchStart = index.normalized.toLowerCase().indexOf(needle.toLowerCase());
  }
  if (matchStart === -1) {
    return null;
  }

  const matchEnd = matchStart + needle.length;
  let start = null;
  let end = null;

  for (let i = matchStart; i < matchEnd; i++) {
    const pos = index.positions[i];
    if (pos) {
      if (!start) {
        start = pos;
      }
      end = pos;
    }
  }

  if (!start || !end) {
    return null;
  }

  return { start, end };
}

/**
 * Match a list of quotes against the rendered PDF.js text layer DOM,
 * returning scale-1 normalized rectangles for matched quotes and the list of unmatched quotes.
 */
export function matchQuotesToRects(textLayerEl, wrapperEl, scale, quotes) {
  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT);
  const segments = [];
  let node = walker.nextNode();
  while (node) {
    if (node.nodeValue && node.nodeValue.length > 0) {
      segments.push({ text: node.nodeValue, meta: node });
    }
    node = walker.nextNode();
  }

  const index = buildTextIndex(segments);
  const wrapperRect = wrapperEl.getBoundingClientRect();
  const safeScale = scale || 1;

  const matched = [];
  const unmatched = [];

  for (const quote of quotes) {
    const span = findQuoteSpan(index, quote);
    if (!span) {
      unmatched.push(quote);
      continue;
    }

    const range = document.createRange();
    range.setStart(span.start.meta, span.start.offset);
    range.setEnd(span.end.meta, span.end.offset + 1);

    const rects = Array.from(range.getClientRects())
      .filter((r) => r.width >= 1 && r.height >= 1)
      .map((r) => ({
        x: (r.left - wrapperRect.left) / safeScale,
        y: (r.top - wrapperRect.top) / safeScale,
        w: r.width / safeScale,
        h: r.height / safeScale,
      }));

    if (rects.length === 0) {
      unmatched.push(quote);
      continue;
    }

    matched.push({ quote, rects });
  }

  return { matched, unmatched };
}
