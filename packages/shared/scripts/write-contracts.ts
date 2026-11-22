// Regenerates contracts/*.schema.json from the zod schemas. Run after changing a contract.
import { writeFileSync } from "node:fs";

import { questionDraftJsonSchema } from "../src/contracts/question-draft.ts";

const target = new URL("../contracts/question-draft.schema.json", import.meta.url);
writeFileSync(target, `${JSON.stringify(questionDraftJsonSchema(), null, 2)}\n`);
console.log(`wrote ${target.pathname}`);
