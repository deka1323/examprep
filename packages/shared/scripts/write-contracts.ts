// Regenerates contracts/*.schema.json from the zod schemas. Run after changing a contract:
//   pnpm --filter @examprep/shared contracts
import { writeFileSync } from "node:fs";

import { examCycleProposalJsonSchema } from "../src/contracts/exam-cycle-proposal.ts";
import { questionDraftJsonSchema } from "../src/contracts/question-draft.ts";

const contracts = {
  "question-draft": questionDraftJsonSchema(),
  "exam-cycle-proposal": examCycleProposalJsonSchema(),
};

for (const [name, schema] of Object.entries(contracts)) {
  const target = new URL(`../contracts/${name}.schema.json`, import.meta.url);
  writeFileSync(target, `${JSON.stringify(schema, null, 2)}\n`);
  console.log(`wrote contracts/${name}.schema.json`);
}
