import test from "node:test";
import assert from "node:assert/strict";
import {
  chunkDocument,
  tokenize,
  rankBm25,
  fuseRankedResults,
  buildSourceCitation
} from "../src/knowledge/hybrid-retrieval.js";

test("chunkDocument preserves exact source offsets and reconstructable text", () => {
  const source = "First paragraph has useful facts.\n\nSecond paragraph has more evidence.";
  const chunks = chunkDocument(source, { maxChars: 36, overlapChars: 8 });
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.equal(source.slice(chunk.start, chunk.end), chunk.text);
    assert.ok(chunk.start >= 0 && chunk.end <= source.length);
  }
  assert.ok(chunks.some(chunk => chunk.text.includes("Second paragraph")));
});

test("chunkDocument rejects invalid limits and handles empty input", () => {
  assert.deepEqual(chunkDocument("   "), []);
  assert.throws(() => chunkDocument("text", { maxChars: 64, overlapChars: 64 }), /overlap/);
});

test("tokenize normalizes case and ignores punctuation", () => {
  assert.deepEqual(tokenize("Megan's PRIVATE-RAG, Search!"), ["megan", "s", "private", "rag", "search"]);
});

test("BM25 ranks documents with stronger query-term evidence first", () => {
  const results = rankBm25("hybrid retrieval ranking", [
    { id: "a", text: "A recipe for banana bread." },
    { id: "b", text: "Hybrid retrieval combines lexical retrieval and semantic ranking." },
    { id: "c", text: "Ranking search results with BM25 improves lexical retrieval." }
  ]);
  assert.equal(results[0].id, "b");
  assert.ok(results.some(item => item.id === "c"));
});

test("reciprocal-rank fusion combines lexical and semantic lists without duplicate chunks", () => {
  const fused = fuseRankedResults(
    [{ id: "a" }, { id: "b" }],
    [{ id: "b" }, { id: "c" }]
  );
  assert.equal(fused.length, 3);
  assert.equal(fused[0].id, "b");
  assert.ok(fused[0].score > fused[1].score);
});

test("citation builder returns the exact source span and rejects mismatched offsets", () => {
  const source = { id: "doc-1", name: "Policy.pdf", text: "Access requires approval." };
  const citation = buildSourceCitation(source, 7, 15);
  assert.equal(citation.quote, "requires");
  assert.equal(citation.sourceName, "Policy.pdf");
  assert.throws(() => buildSourceCitation(source, 0, 999), /outside/);
});


test("chunkDocument never splits UTF-16 surrogate pairs at chunk or overlap boundaries", () => {
  const source = "a".repeat(31) + "😀" + "b".repeat(100);
  const chunks = chunkDocument(source, { maxChars: 32, overlapChars: 4 });
  assert.ok(chunks.some(chunk => chunk.text.includes("😀")));
  for (const chunk of chunks) {
    assert.equal(source.slice(chunk.start, chunk.end), chunk.text);
    for (let index = 0; index < chunk.text.length; index += 1) {
      const code = chunk.text.charCodeAt(index);
      if (code >= 0xd800 && code <= 0xdbff) {
        assert.ok(index + 1 < chunk.text.length);
        const low = chunk.text.charCodeAt(index + 1);
        assert.ok(low >= 0xdc00 && low <= 0xdfff);
        index += 1;
      } else {
        assert.ok(code < 0xdc00 || code > 0xdfff);
      }
    }
  }
});
