// Best effort only. Keep surrounding diagnostics useful without retaining credentials.
const SECRET_KEY =
  "\\b[\\w.-]{0,96}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key(?:[_-]?id)?|private[_-]?key|authorization|_auth|signature|sig)";
const QUOTED_VALUE =
  '"(?:\\\\[^\\r\\n]|[^"\\\\\\r\\n])*(?:"|(?=\\r|\\n|$))|\'(?:\\\\[^\\r\\n]|[^\'\\\\\\r\\n])*(?:\'|(?=\\r|\\n|$))';
const FLAG_SECRET = new RegExp(
  `(--(?:password|token|api-key|secret|auth-token)[ \\t]+)(?:${QUOTED_VALUE}|\\S+)`,
  "gi",
);
const KEY_VALUE_SECRET = new RegExp(
  `(${SECRET_KEY}["']?[ \\t]*[:=][ \\t]*)(?:${QUOTED_VALUE}|(?:(?![ \\t]${SECRET_KEY}["']?[ \\t]*[:=])[^\\r\\n])+)`,
  "gi",
);

export function redact(text: string): string {
  return text
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi,
      "[REDACTED]",
    )
    .replace(/(\b(?:set-cookie|cookie|(?:proxy-)?authorization):[ \t]*)[^\r\n]+/gi, "$1[REDACTED]")
    .replace(/(\b[a-z][a-z0-9+.-]{0,31}:\/\/)[^/\s]+@/gi, "$1[REDACTED]@")
    .replace(/(\b(?:bearer|basic)[ \t]+)[\w.~+/=-]+/gi, "$1[REDACTED]")
    .replace(FLAG_SECRET, "$1[REDACTED]")
    .replace(KEY_VALUE_SECRET, "$1[REDACTED]")
    .replace(
      /\b(?:gh[pousr]_[\w-]{16,}|github_pat_[\w-]{16,}|glpat-[\w-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|sk-(?:proj-)?[\w-]{16,}|sk_(?:live|test)_[\w-]{12,}|xox[baprs]-[\w-]{10,}|npm_[\w-]{16,}|AIza[\w-]{30,}|eyJ[\w-]{5,}\.[\w-]+\.[\w-]+)/g,
      "[REDACTED]",
    );
}
