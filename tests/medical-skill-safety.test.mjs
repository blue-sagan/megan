import test from "node:test";
import assert from "node:assert/strict";
import { medicalSkillSafetyInstructionForSkills } from "../worker.js";

test("medical and biomedical skills activate a clear non-clinical safety boundary", () => {
  const instruction = medicalSkillSafetyInstructionForSkills([
    { category: "Medical · OpenMedSkills" },
    { category: "Biomedical Research · K-Dense" }
  ]);

  assert.match(instruction, /education, research, and documentation drafts/i);
  assert.match(instruction, /Do not diagnose/i);
  assert.match(instruction, /Do not prescribe/i);
  assert.match(instruction, /Do not use real patient data/i);
  assert.match(instruction, /qualified healthcare professional/i);
});

test("non-medical skills do not add medical restrictions to ordinary tasks", () => {
  assert.equal(medicalSkillSafetyInstructionForSkills([
    { category: "Independent Engineering" },
    { category: "Copywriting & Marketing" }
  ]), "");
});
