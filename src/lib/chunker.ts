// Placeholders for week 4 (real chunking with overlap, and real token counts).

// Cut the text into chunks of at most maxWords words.
export function splitIntoChunks(text: string, maxWords = 500): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  return chunks;
}

// A rough estimate: 1 token is about 0.75 words, so tokens = words x 1.33.
export function estimateTokens(text: string): number {
  return Math.ceil(text.split(/\s+/).filter(Boolean).length * 1.33);
}
