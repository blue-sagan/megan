const PRIORITY = [
  /security|secure|threat|vulnerab/,
  /cloudflare|workers|durable objects|wrangler/,
  /supabase|database|postgres|auth/,
  /frontend|web app|ui|design/,
  /testing|test automation|playwright|browser/,
  /coding|software|engineering|debug/,
  /research|perplexity|search|fact.check/,
  /automation|mcp|composio|integration/,
  /document|writing|content/,
  /seo|marketing/
];

export function getFeaturedSkills(skills = [], limit = 6) {
  return skills
    .filter(skill => skill && skill.enabled)
    .map((skill, index) => {
      const text = [skill.name, skill.description, skill.category].join(" ").toLowerCase();
      const rank = PRIORITY.findIndex(pattern => pattern.test(text));
      return { skill, rank: rank < 0 ? PRIORITY.length : rank, index };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map(item => item.skill);
}
