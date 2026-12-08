/**
 * Configures a root collection id for a test file.
 *
 * `repo/repo-config.ts` resolves `ROOT_COLLECTION_ID` once at module load, so this
 * MUST be the FIRST import in any file that exercises the configured-root path
 * — ESM evaluates imports in source order.
 *
 * `node --test` runs each test file in its own process, so files without this
 * import see the unset case (the level-0 listing).
 */
export const TEST_ROOT_COLLECTION_ID = 'test-root-collection';
process.env['ROOT_COLLECTION_ID'] = TEST_ROOT_COLLECTION_ID;
