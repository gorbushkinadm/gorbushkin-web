// Telegram's limit for the text of one message, in UTF-16 code units
export const MESSAGE_TEXT_LIMIT = 4096;

const SEARCH_QUERY_MAX_WORDS = 8;
const SEARCH_QUERY_MAX_LENGTH = 64;
const WORD_RE = /[\p{L}\p{N}]+/gu;
const HIGH_SURROGATE_RE = /[\uD800-\uDBFF]/;

// Cuts a long text into messages at line breaks. A single line longer than the limit is cut inside.
export function splitText(text: string, limit = MESSAGE_TEXT_LIMIT) {
  const parts: string[] = [];
  let current: string | undefined;

  const flush = () => {
    if (current?.trim()) parts.push(current);
    current = undefined;
  };

  for (const line of text.split('\n')) {
    if (current !== undefined && current.length + 1 + line.length <= limit) {
      current += `\n${line}`;
      continue;
    }

    flush();

    let rest = line;
    while (rest.length > limit) {
      // A pair of surrogates stays in one part
      const cutAt = HIGH_SURROGATE_RE.test(rest[limit - 1]) ? limit - 1 : limit;
      parts.push(rest.slice(0, cutAt));
      rest = rest.slice(cutAt);
    }
    current = rest;
  }

  flush();

  return parts;
}

// Two copies of one message can differ in spaces and line breaks only
export function normalizeText(text: string) {
  return text.replace(/\s+/g, ' ').trim();
}

// Telegram searches by words, so the query is the first words of the longest line of the text
export function buildSearchQuery(text: string) {
  const longestLine = text.split('\n').reduce((longest, line) => (line.length > longest.length ? line : longest), '');
  const words = longestLine.match(WORD_RE) || [];

  let query = '';
  for (const word of words.slice(0, SEARCH_QUERY_MAX_WORDS)) {
    const next = query ? `${query} ${word}` : word;
    if (next.length > SEARCH_QUERY_MAX_LENGTH) break;
    query = next;
  }

  return query;
}
