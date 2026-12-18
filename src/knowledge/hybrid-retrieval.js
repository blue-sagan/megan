const DEFAULT_MAX_CHARS = 1200;
const DEFAULT_OVERLAP_CHARS = 160;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

export function tokenize(value) {
  return String(value ?? "").toLocaleLowerCase("en")
    .match(/[\p{L}\p{N}]+/gu) || [];
}

export function chunkDocument(value, options = {}) {
  const source = String(value ?? "");
  if (!source.trim()) return [];
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  const overlapChars = options.overlapChars ?? DEFAULT_OVERLAP_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < 32 || maxChars > 12000) {
    throw new Error("maxChars must be an integer between 32 and 12000.");
  }
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars) {
    throw new Error("overlapChars must be a non-negative integer smaller than maxChars.");
  }

  const chunks = [];
  let cursor = 0;
  while (cursor < source.length) {
    let start = cursor;
    while (start < source.length && /\s/.test(source[start])) start += 1;
    if (start >= source.length) break;

    let end = Math.min(source.length, start + maxChars);
    if (end < source.length) {
      const floor = start + Math.floor(maxChars * 0.6);
      const boundary = source.lastIndexOf(" ", end);
      const newline = source.lastIndexOf("\n", end);
      const split = Math.max(boundary, newline);
      if (split >= floor) end = split;
    }
    if (end < source.length && end > start) {
      const before = source.charCodeAt(end - 1);
      const after = source.charCodeAt(end);
      if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end -= 1;
    }
    while (end > start && /\s/.test(source[end - 1])) end -= 1;
    if (end <= start) end = Math.min(source.length, start + maxChars);

    chunks.push({ text: source.slice(start, end), start, end });
    if (end >= source.length) break;

    cursor = Math.max(start + 1, end - overlapChars);
    if (cursor < end && cursor > 0) {
      const before = source.charCodeAt(cursor - 1);
      const after = source.charCodeAt(cursor);
      if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) cursor += 1;
    }
    while (cursor < end && /\s/.test(source[cursor])) cursor += 1;
  }
  return chunks;
}

export function rankBm25(query, documents, options = {}) {
  const queryTerms = [...new Set(tokenize(query))];
  if (!queryTerms.length || !Array.isArray(documents) || !documents.length) return [];
  const k1 = Number.isFinite(options.k1) && options.k1 > 0 ? options.k1 : BM25_K1;
  const b = Number.isFinite(options.b) && options.b >= 0 && options.b <= 1 ? options.b : BM25_B;
  const prepared = documents.map((document, index) => {
    const terms = tokenize(document?.text);
    const frequencies = new Map();
    for (const term of terms) frequencies.set(term, (frequencies.get(term) || 0) + 1);
    return { document, index, terms, frequencies };
  });
  const averageLength = prepared.reduce((sum, item) => sum + item.terms.length, 0) / prepared.length || 1;
  const scores = prepared.map(item => {
    let score = 0;
    for (const term of queryTerms) {
      const frequency = item.frequencies.get(term) || 0;
      if (!frequency) continue;
      const documentFrequency = prepared.reduce((count, candidate) =>
        count + (candidate.frequencies.has(term) ? 1 : 0), 0);
      const inverse = Math.log(1 + (prepared.length - documentFrequency + 0.5) / (documentFrequency + 0.5));
      const denominator = frequency + k1 * (1 - b + b * item.terms.length / averageLength);
      score += inverse * (frequency * (k1 + 1)) / denominator;
    }
    return { ...item.document, score, _index: item.index };
  });
  return scores.filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a._index - b._index)
    .map(({ _index, ...item }) => item);
}

export function fuseRankedResults(lexicalResults, semanticResults, options = {}) {
  const rankConstant = Number.isInteger(options.rankConstant) && options.rankConstant > 0
    ? Math.min(options.rankConstant, 1000) : 60;
  const fused = new Map();
  for (const [source, results] of [
    ["lexical", Array.isArray(lexicalResults) ? lexicalResults : []],
    ["semantic", Array.isArray(semanticResults) ? semanticResults : []]
  ]) {
    results.forEach((item, index) => {
      const id = String(item?.id ?? "");
      if (!id) return;
      const existing = fused.get(id) || { ...item, id, score: 0, sources: [] };
      existing.score += 1 / (rankConstant + index + 1);
      if (!existing.sources.includes(source)) existing.sources.push(source);
      fused.set(id, existing);
    });
  }
  return [...fused.values()].sort((a, b) =>
    b.score - a.score || a.id.localeCompare(b.id));
}

export function buildSourceCitation(source, start, end) {
  const text = String(source?.text ?? "");
  if (!source?.id || !Number.isInteger(start) || !Number.isInteger(end) ||
      start < 0 || end <= start || end > text.length) {
    throw new Error("Citation offsets are outside the source text.");
  }
  return {
    sourceId: String(source.id),
    sourceName: String(source.name || "Untitled source").slice(0, 180),
    start,
    end,
    quote: text.slice(start, end)
  };
}
