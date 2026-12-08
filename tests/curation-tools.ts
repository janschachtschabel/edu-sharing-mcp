/**
 * curation-tools.ts – Test helper (NOT a test file; excluded by the `*.test.ts`
 * glob). Re-exports the curation tool names from the one list the server itself
 * uses (`src/tools/curation/curation-tools.ts`), so the tests and the server
 * instructions cannot disagree about which tools write.
 */

export { CURATION_TOOLS, MUTATING_TOOLS } from '../src/tools/curation/curation-tools.js';
