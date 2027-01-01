import { SNIPPET_MAX } from "@/lib/llm/triage";

// Snippet extraction (contracts/llm.md): HTML-stripped, whitespace-normalized,
// hard-truncated to 280 characters. Operates on the bounded in-memory chunk only.
const HTML_HINT = /<\/?(html|body|p|div|br|table|tr|td|span|a|h[1-6])\b/i;
const TAGS = /<[^>]*>/g;
const WS = /\s+/g;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m) => ENTITIES[m] ?? m);
}

export function extractSnippet(rawChunk: string): string {
  const looksLikeHtml = HTML_HINT.test(rawChunk);
  const stripped = looksLikeHtml ? rawChunk.replace(TAGS, " ") : rawChunk;
  const normalized = decodeEntities(stripped).replace(WS, " ").trim();
  const chars = Array.from(normalized);
  return chars.length <= SNIPPET_MAX ? normalized : chars.slice(0, SNIPPET_MAX).join("");
}
