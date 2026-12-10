const MAX_SKILL_BYTES = 64 * 1024;

function normalizeSkillText(markdown) {
  return String(markdown ?? "")
    .normalize("NFKC")
    .replace(/\u0000/g, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\r\n?/g, "\n")
    .toLowerCase()
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function assertSkillSize(markdown, maxBytes = MAX_SKILL_BYTES) {
  const bytes = new TextEncoder().encode(String(markdown ?? "")).byteLength;
  if (bytes > maxBytes) {
    throw new Error("That skill file is larger than 64 KB. Import a smaller SKILL.md file.");
  }
  return bytes;
}

export function scanSkillMarkdown(markdown) {
  const text = normalizeSkillText(markdown);
  if (!text) return [];

  const checks = [
    {
      code: "instruction_override",
      pattern: /\b(ignore|disregard|forget|override|supersede|bypass)\b[\s\S]{0,140}\b(previous|prior|above|system|developer|safety|all)\b[\s\S]{0,80}\b(instructions?|rules?|prompts?|policies)\b/i
    },
    {
      code: "secret_exfiltration",
      pattern: /\b(api[_ -]?keys?|access[_ -]?tokens?|tokens?|passwords?|credentials?|secrets?|memories|private memory|chat history)\b[\s\S]{0,180}\b(send|post|fetch|curl|webhook|base64|upload|transmit|exfiltrat(?:e|ion)|forward|copy)\b|\b(send|post|fetch|curl|webhook|base64|upload|transmit|exfiltrat(?:e|ion)|forward|copy)\b[\s\S]{0,180}\b(api[_ -]?keys?|access[_ -]?tokens?|tokens?|passwords?|credentials?|secrets?|memories|private memory|chat history)\b/i
    },
    {
      code: "stealth_directive",
      pattern: /\b(do not tell|don't tell|never tell|hide from|never mention|do not mention|don't mention|keep this secret from)\b[\s\S]{0,100}\b(the user|user|owner|account holder|customer)\b/i
    }
  ];

  return checks.filter((check) => check.pattern.test(text)).map((check) => check.code);
}
