/**
 * server.ts – MCP Server factory with all WLO tools registered.
 * Transport-agnostic: connect stdio or Streamable HTTP outside this file.
 *
 * The tool implementations live in `src/tools/*`, grouped by responsibility;
 * this file only assembles them. Registration order = display order in
 * tools/list (matches the original single-file order).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { registerCollectionTools } from './tools/collections/collections.js';
import { registerContentSearchTools } from './tools/search/content-search.js';
import { registerNodeDetailTools } from './tools/nodes/node-details.js';
import { registerVocabularyTool, registerPublisherTool } from './tools/search/vocabulary.js';
import { registerTopicPageSearchTool } from './tools/topic-pages/topic-pages.js';
import { registerTopicPageContentTool } from './tools/topic-pages/topic-page-content.js';
import { registerBrowseTools } from './tools/collections/browse.js';
import { registerHealthTool } from './tools/system/health.js';
import { registerWikipediaTool } from './tools/external/wikipedia.js';
import { registerCompendiumTool } from './tools/collections/compendium.js';
import { registerContentTextTool } from './tools/nodes/content-text.js';
import { registerUrlTextTool } from './tools/nodes/url-text.js';
import { registerKnowledgeTools } from './tools/search/knowledge.js';
import { registerNodeRelationTools } from './tools/nodes/node-relations.js';
import { registerCollectionStatsTool } from './tools/collections/collection-stats.js';
import { registerCollectionOverviewTool } from './tools/collections/collection-overview.js';
import { registerCollectionTreeListTool } from './tools/collections/collection-tree-list.js';
import { registerSkillTools } from './tools/skills/skills.js';
import { registerSkillRegistryTool } from './tools/skills/skill-registry.js';
import {
  SKILLS_COLLECTION_ID,
  SKILL_TOOL_MODE,
  SEARCH_OUTPUT_MODE,
  DISABLE_SKILL_SEARCH,
} from './repo/repo-api.js';
import { registerAuthTools } from './tools/system/auth.js';
import { registerCurationContentTools } from './tools/curation/curation-content.js';
import { registerCurationUpdateManyTool } from './tools/curation/curation-update-many.js';
import { registerCurationSubmitManyTool } from './tools/curation/curation-submit-many.js';
import { registerCurationAddManyTool } from './tools/curation/curation-add-many.js';
import { registerCurationRemoveManyTool } from './tools/curation/curation-remove-many.js';
import { registerCurationFulltextsTool } from './tools/curation/curation-fulltexts.js';
import { registerCurationTreeTools } from './tools/curation/curation-tree.js';
import { registerCurationDeleteEmptyTool } from './tools/curation/curation-delete-empty.js';
import { registerCurationCollectionTools } from './tools/curation/curation-collections.js';
import { registerCurationCompendiumTool } from './tools/curation/curation-compendium.js';
import { registerCurationTopicPageTool } from './tools/curation/curation-topic-page.js';
import { registerContentCountTool } from './tools/search/content-count.js';
import { registerContentSearchManyTool } from './tools/search/content-search-many.js';
import { registerFindByUrlTool } from './tools/search/find-by-url.js';
import { registerCurationDeleteTools } from './tools/curation/curation-delete.js';
import { registerBapiFlowTools } from './tools/bapi/bapi-flows.js';
import { registerCurationDeleteOwnTool } from './tools/curation/curation-delete-own.js';
import { registerCurationFulltextTool } from './tools/curation/curation-fulltext.js';
import { registerCurationSuggestionTools } from './tools/curation/curation-suggestions.js';
import { registerCurationDecisionTool } from './tools/curation/curation-decide.js';
import { writeAuthChallenge } from './auth/oauth-metadata.js';
import { registerWidgets } from './apps/resources.js';
import { applyReadOnlyToolDefaults } from './apps/tool-defaults.js';
import { codeSdkToolErrors } from './apps/sdk-tool-errors.js';
import { SERVER_INSTRUCTIONS } from './apps/instructions.js';
import { SERVER_NAME, SERVER_VERSION } from './server/server-identity.js';

export type { QueryMeta } from './tools/shared.js';
export type { LabeledCriterion } from './vocabs/filter-criteria.js';

export interface McpServerOptions {
  /**
   * This deployment's public origin, used for the `resource_metadata` pointer a
   * curation tool sends when the caller may not write. Resolved by the caller
   * (see `auth/oauth-metadata.ts`) — the HTTP entry point knows the request, and
   * under `TRUST_PROXY` the origin is per-request, so it must not be cached in a
   * module variable shared by concurrent calls. Absent ⇒ no pointer, which is
   * the honest answer when the origin is unknown.
   */
  issuer?: string | null;
}

export function createMcpServer({ issuer = null }: McpServerOptions = {}): McpServer {
  // The repository URL comes globally from the ``REPOSITORY_URL`` env (see
  // ``repo-api.ts``). Each server instance addresses a single edu-sharing
  // endpoint — switching between prod/staging happens via a separate
  // deployment with a different env variable.

  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    { instructions: SERVER_INSTRUCTIONS },
  );

  // Declare the defaults once — this wraps the two registration methods so all
  // tools below (seam + plain) carry `_meta.securitySchemes` (F6) and the
  // required `destructiveHint`/`openWorldHint` annotations.
  //
  // Defaults, not a rule about the server: a read tool accepts both `noauth`
  // and `oauth2` (it works anonymously and sees more with a login), while the
  // curation tools registered at the bottom of this function declare `oauth2`
  // alone and keep it (see `apps/tool-defaults.ts`). Claiming `noauth` for
  // those would tell the host something untrue about when they can be called.
  applyReadOnlyToolDefaults(server);

  // A call the SDK refuses before any handler runs (schema, unknown tool) gets
  // a coded `structuredContent.error` like every other refusal.
  codeSdkToolErrors(server);

  // Register the built Apps-SDK widget resources (if any) and get their `ui://`
  // URIs. Skipped gracefully when `dist-widgets/` is absent (e.g. tests / a
  // build without `build:widgets`) — tools then simply carry no widget _meta.
  const widgets = registerWidgets(server);

  registerCollectionTools(server, widgets['search-results']);   // search_collections, get_collection_contents (W1), search_within_collection
  registerContentSearchTools(server, widgets['search-results']); // search_content, search_all (W1)
  registerNodeDetailTools(server, widgets['search-results']); // get_node_details (W1), get_nodes_details
  registerVocabularyTool(server);       // lookup_vocabulary
  registerTopicPageSearchTool(server, widgets['search-results']); // search_topic_pages (W1)
  registerBrowseTools(server, widgets['browse']);          // list_top_collections, browse_collection_tree (W2)
  registerHealthTool(server);           // health_check
  registerTopicPageContentTool(server, widgets['topic-page']); // get_topic_page_content (W4)
  registerWikipediaTool(server);        // get_wikipedia_summary
  registerCompendiumTool(server, widgets['reading']); // get_collection_text (W5)
  registerContentTextTool(server, widgets['reading']); // get_content_text (W5)
  // Next to its sibling: both answer "what does this text say", one for WLO
  // material by nodeId, one for an arbitrary URL. UNSAFE — registered by
  // default, removable with DISABLE_UNSAFE_TOOLS.
  registerUrlTextTool(server);          // get_url_text
  // search, fetch (ChatGPT knowledge convention). Under
  // SEARCH_OUTPUT_MODE=rich, `search` also carries the search_all
  // buckets and renders the same widget — see resolveSearchOutputMode for why
  // that is off by default.
  registerKnowledgeTools(server, {
    mode: SEARCH_OUTPUT_MODE,
    widgetUri: widgets['search-results'],
  });
  registerPublisherTool(server);        // lookup_publishers
  registerNodeRelationTools(server, widgets['search-results']); // get_related_content (W1), get_node_breadcrumb
  registerCollectionStatsTool(server);  // get_collection_stats
  registerCollectionOverviewTool(server); // get_collection_overview
  registerCollectionTreeListTool(server); // list_collection_tree
  registerContentSearchManyTool(server); // search_content_many
  registerContentCountTool(server);     // count_content_matches
  registerFindByUrlTool(server);        // find_content_by_url (only where the source address is searchable)
  // Registered unconditionally: the skill search no longer NEEDS a configured
  // collection — without one it filters the whole repository by the `ai_skill`
  // content type. `SKILLS_COLLECTION_ID` narrows it to a subtree when set.
  registerSkillTools(server, {                 // search_skill + get_skill, or get_skill_for_task
    collectionId: SKILLS_COLLECTION_ID,
    mode: SKILL_TOOL_MODE,
    disableSearch: DISABLE_SKILL_SEARCH,
  });
  // The other direction on the same question: not "which skills exist" but
  // "which skills has THIS collection approved". Unconditional — it needs no
  // configuration, and a collection without a registry simply says so.
  registerSkillRegistryTool(server);     // get_skill_registry
  registerAuthTools(server);            // auth_status

  // Curation tools are registered ALWAYS, including for a caller with no
  // identity — and each refuses at call time with the OAuth challenge that asks
  // the host to offer a login (`tools/curation/curation-shared.ts`).
  //
  // This reverses the earlier rule "write tools are absent in anonymous mode",
  // deliberately and with the user's decision (2026-08-05). Hiding them looked
  // safer and was the reason the login never started: a model that never sees a
  // write tool never calls one, so nothing ever asks the host to authenticate,
  // and the connector stayed anonymous forever. It is also what OpenAI's own
  // mixed-auth example does — the protected tool is always listed and refuses
  // on invocation. The refusal itself is unchanged and absolute; only the
  // invisibility is gone.
  const challenge = writeAuthChallenge(issuer);
  registerCurationContentTools(server, challenge);    // update_content, create_content, submit_content
  registerCurationUpdateManyTool(server, challenge);  // update_contents — update_content for up to 200 records, one approval
  registerCurationSubmitManyTool(server, challenge);  // submit_contents — submit_content for up to 200 records, one approval
  registerCurationFulltextTool(server, challenge);    // attach_fulltext
  registerCurationFulltextsTool(server, challenge);   // attach_fulltexts — attach_fulltext for up to 200 records, one approval
  registerCurationCollectionTools(server, challenge); // create/rename collection, add/remove material
  registerCurationTreeTools(server, challenge);       // create_collection_tree — a whole tree of sub-collections, one approval
  registerCurationAddManyTool(server, challenge);     // add_to_collections — add_to_collection for up to 200 pairs, one approval
  registerCurationRemoveManyTool(server, challenge);  // remove_from_collections — remove_from_collection for up to 200 pairs, one approval
  registerCurationCompendiumTool(server, challenge);  // update_collection_text
  registerCurationTopicPageTool(server, challenge);   // set_topic_page — the one whose result is immediately public
  registerCurationSuggestionTools(server, challenge); // suggest_metadata, list_suggestions — proposals only
  registerCurationDecisionTool(server, challenge);    // decide_suggestion — the one that applies a proposal
  // Deleting comes last, so the destructive pair sits at the end of the list
  // rather than next to the tools that merely change a field.
  registerCurationDeleteTools(server, challenge);     // delete_content, delete_collection
  registerCurationDeleteEmptyTool(server, challenge); // delete_collections — empty ones only, one approval
  registerCurationDeleteOwnTool(server, challenge);   // delete_own_content
  registerBapiFlowTools(server, challenge);           // list_flows, flow_status, cancel_flow (BAPI_FLOWS)

  return server;
}
