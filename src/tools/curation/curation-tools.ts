/**
 * tools/curation/curation-tools.ts – the names of the curation tools, in ONE
 * place.
 *
 * The server instructions need them (a sentence promising write tools must not
 * stand over a deployment that registers none), and so does every test that
 * tells a curation tool from a read tool. The list is pinned against the
 * registered surface in both directions by `tests/server/server.test.ts`: each
 * tool's `readOnlyHint` must equal "not in MUTATING_TOOLS", so a new write tool
 * missing here fails there.
 */

/** Every curation tool. A new one belongs here, or the checks skip it. */
export const CURATION_TOOLS: readonly string[] = [
  'update_content', 'update_contents', 'create_content', 'submit_content', 'submit_contents', 'attach_fulltext', 'attach_fulltexts',
  'create_collection', 'rename_collection', 'create_collection_tree',
  'add_to_collection', 'add_to_collections', 'remove_from_collection', 'remove_from_collections',
  'update_collection_text',
  'set_topic_page',
  // Reading proposals is gated too: they are curation workflow, not public data.
  'suggest_metadata', 'list_suggestions', 'decide_suggestion',
  'delete_content', 'delete_collection', 'delete_collections', 'delete_own_content',
];

/**
 * The ones that change something — everything above except the one that only
 * READS proposals. `list_suggestions` is `readOnlyHint: true` and `oauth2` at
 * the same time, and both are true of it: it reads, but only for someone who
 * may curate.
 */
export const MUTATING_TOOLS: readonly string[] = CURATION_TOOLS.filter(n => n !== 'list_suggestions');
