-- Add the Sculta 3D modeling Agent Skill to Megan's shared platform catalogue.
-- Skill text remains hosted by the upstream project and is fetched on demand
-- through the repository allowlist in worker.js; no upstream scripts are executed.

insert into public.megan_platform_skills
  (id, name, category, description, source_uri, skill_markdown, enabled, updated_at)
values
  (
    'sculta:sculta:sculta',
    'sculta',
    '3D Modeling & CAD',
    'Create, modify, inspect, render, and export watertight 3D polyhedral models, mechanical parts, assemblies, and CAD files with the Sculta pure-Rust engine. Use for 3D mesh/CAD generation, gears, enclosures, brackets, threads, lofts, pipes, boolean modeling, GLB/STEP/3MF/STL/OBJ exports, studio PNG previews, and dimensioned SVG blueprints. Upstream project: wrong-nebula/sculta (GPL-3.0-or-later).',
    'https://raw.githubusercontent.com/wrong-nebula/sculta/main/SKILL.md',
    '',
    true,
    now()
  )
on conflict (id) do update set
  name = excluded.name,
  category = excluded.category,
  description = excluded.description,
  source_uri = excluded.source_uri,
  skill_markdown = excluded.skill_markdown,
  enabled = true,
  updated_at = now();
