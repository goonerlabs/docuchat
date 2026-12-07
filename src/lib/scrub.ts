// Remove secrets from text before it goes to a log or to a client (week 4 day 3, lesson 3.3).
// An error message or a stack can hold a token, an API key or a connection string. Pino
// "redact" removes known FIELDS (password, authorization). These patterns find secrets INSIDE
// a string.
const SECRET_PATTERNS: [RegExp, string][] = [
  // "Bearer <token>" in a header that was copied into a message
  [/Bearer\s+[A-Za-z0-9\-._~+/]+=*/g, "Bearer [REDACTED]"],
  // A JWT anywhere: three base64url parts, the first starts with "eyJ" ({"alg"...)
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]"],
  // OpenAI keys: "sk-..." and the new "sk-proj-..." (with "-" and "_"; the lesson pattern misses them)
  [/\bsk-[A-Za-z0-9_-]{20,}/g, "[REDACTED_KEY]"],
  // The password in a connection string: postgresql://user:PASSWORD@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:/\s@]*:)[^@\s]+@/gi, "$1[REDACTED]@"],
  // password=..., "password": "...", secret: ...
  [/((?:password|passwd|secret|api[_-]?key|token)["']?\s*[:=]\s*["']?)[^"'\s,}&]+/gi, "$1[REDACTED]"],
];

export function scrubSecrets(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}
