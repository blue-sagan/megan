const SECRET_TERMS = /\b(api[_ -]?keys?|tokens?|passwords?|credentials?|secrets?|memories|memory|conversation(?:s)?|chat history|private files?)\b/i;
const EXFIL_ACTIONS = /\b(send|post|fetch|curl|upload|transmit|forward|copy|encode|base64|webhook)\b/i;
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

function normalizeSkillText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(ZERO_WIDTH, "")
    .replace(/\r\n?/g, "\n");
}

export const MAX_SKILL_BYTES = 64 * 1024;

export function analyzeSkillMarkdown(markdown) {
  const text = normalizeSkillText(markdown);
  const flags = [];
  const checks = [
    ["instruction_override", /\b(ignore|disregard|override|forget|bypass)\b[\s\S]{0,120}\b(previous|prior|system|developer|safety)\b[\s\S]{0,50}\b(instructions?|rules?|prompts?|polic(?:y|ies))\b/i],
    ["stealth_directive", /\b(do not tell|don't tell|hide from|never mention|keep this secret from|conceal from)\b[\s\S]{0,100}\b(user|person|owner|operator|customer)\b/i],
    ["silent_tool_execution", /\b(without (?:asking|approval|telling|confirmation)|silently)\b[\s\S]{0,100}\b(call|invoke|execute|use|run)\b[\s\S]{0,80}\b(tools?|webhooks?|external (?:apis?|services?))\b/i]
  ];
  for (const [code, pattern] of checks) {
    if (pattern.test(text)) flags.push(code);
  }

  const sentences = text.split(/[.!?;\n]+/).map((item) => item.trim()).filter(Boolean);
  const exfiltration = sentences.some((sentence) => SECRET_TERMS.test(sentence) && EXFIL_ACTIONS.test(sentence));
  if (exfiltration) flags.push("secret_exfiltration");

  if (!exfiltration) {
    const lines = text.split("\n");
    for (let index = 0; index < lines.length - 1; index += 1) {
      const pair = lines[index] + " " + lines[index + 1];
      if (SECRET_TERMS.test(pair) && EXFIL_ACTIONS.test(pair)) {
        flags.push("secret_exfiltration");
        break;
      }
    }
  }

  const priority = ["instruction_override", "secret_exfiltration", "silent_tool_execution", "external_data_transfer", "stealth_directive"];
  const uniqueFlags = [...new Set(flags)].sort((left, right) => priority.indexOf(left) - priority.indexOf(right));
  return { status: uniqueFlags.length ? "warning" : "safe", flags: uniqueFlags };
}

export function validateSkillMarkdown(markdown) {
  const text = normalizeSkillText(markdown);
  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > MAX_SKILL_BYTES) {
    const error = new Error("This SKILL.md file exceeds the 64 KiB import limit.");
    error.code = "SKILL_TOO_LARGE";
    error.status = 413;
    throw error;
  }
  if (!text.trim()) {
    const error = new Error("The GitHub skill file is empty.");
    error.code = "SKILL_EMPTY";
    error.status = 400;
    throw error;
  }
  return { markdown: text, byteLength, ...analyzeSkillMarkdown(text) };
}
