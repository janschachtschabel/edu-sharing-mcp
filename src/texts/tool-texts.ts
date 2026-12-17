/**
 * texts/tool-texts.ts - the base catalog of what the tools advertise.
 *
 * Assembled from one `*.texts.ts` per tool module, kept beside the module it
 * belongs to so a tool and its words move together. Read only through
 * `toolText` (`tool-text.ts`), never imported by a tool module, so layers
 * registered on top of it take effect. Variable parts are `{placeholders}`;
 * see `tool-text.ts` for why.
 *
 * The wording is the contract with the model - several sentences are pinned by
 * tests/tools/tool-descriptions.test.ts and tests/tools/tool-triggers.test.ts.
 *
 * A spread lets a later module silently replace an earlier key, so
 * tests/tools/tool-text.test.ts checks that no key is defined twice.
 */

import { authTexts } from '../tools/system/auth.texts.js';
import { browseTexts } from '../tools/collections/browse.texts.js';
import { collectionStatsTexts } from '../tools/collections/collection-stats.texts.js';
import { collectionOverviewTexts } from '../tools/collections/collection-overview.texts.js';
import { collectionTreeListTexts } from '../tools/collections/collection-tree-list.texts.js';
import { collectionsTexts } from '../tools/collections/collections.texts.js';
import { compendiumTexts } from '../tools/collections/compendium.texts.js';
import { contentCountTexts } from '../tools/search/content-count.texts.js';
import { contentSearchManyTexts } from '../tools/search/content-search-many.texts.js';
import { collectionArgTexts } from '../tools/collections/collection-arg.texts.js';
import { sharedTexts } from '../tools/shared.texts.js';
import { contentSearchTexts } from '../tools/search/content-search.texts.js';
import { contentTextTexts } from '../tools/nodes/content-text.texts.js';
import { curationCollectionsTexts } from '../tools/curation/curation-collections.texts.js';
import { curationCompendiumTexts } from '../tools/curation/curation-compendium.texts.js';
import { curationContentTexts } from '../tools/curation/curation-content.texts.js';
import { curationUpdateManyTexts } from '../tools/curation/curation-update-many.texts.js';
import { curationAddManyTexts } from '../tools/curation/curation-add-many.texts.js';
import { curationRemoveManyTexts } from '../tools/curation/curation-remove-many.texts.js';
import { curationSubmitManyTexts } from '../tools/curation/curation-submit-many.texts.js';
import { curationFulltextsTexts } from '../tools/curation/curation-fulltexts.texts.js';
import { curationTreeTexts } from '../tools/curation/curation-tree.texts.js';
import { curationDeleteEmptyTexts } from '../tools/curation/curation-delete-empty.texts.js';
import { curationDecideTexts } from '../tools/curation/curation-decide.texts.js';
import { bapiFlowTexts } from '../tools/bapi/bapi-flows.texts.js';
import { curationDeleteOwnTexts } from '../tools/curation/curation-delete-own.texts.js';
import { curationDeleteTexts } from '../tools/curation/curation-delete.texts.js';
import { curationFulltextTexts } from '../tools/curation/curation-fulltext.texts.js';
import { curationFieldsTexts } from '../tools/curation/curation-fields.texts.js';
import { curationSuggestionsTexts } from '../tools/curation/curation-suggestions.texts.js';
import { curationTopicPageTexts } from '../tools/curation/curation-topic-page.texts.js';
import { findByUrlTexts } from '../tools/search/find-by-url.texts.js';
import { healthTexts } from '../tools/system/health.texts.js';
import { knowledgeTexts } from '../tools/search/knowledge.texts.js';
import { nodeDetailsTexts } from '../tools/nodes/node-details.texts.js';
import { nodeRelationsTexts } from '../tools/nodes/node-relations.texts.js';
import { profileParamsTexts } from '../tools/profile-params.texts.js';
import { skillRegistryTexts } from '../tools/skills/skill-registry.texts.js';
import { skillsTexts } from '../tools/skills/skills.texts.js';
import { topicPageContentTexts } from '../tools/topic-pages/topic-page-content.texts.js';
import { topicPagesTexts } from '../tools/topic-pages/topic-pages.texts.js';
import { urlTextTexts } from '../tools/nodes/url-text.texts.js';
import { vocabularyTexts } from '../tools/search/vocabulary.texts.js';
import { wikipediaTexts } from '../tools/external/wikipedia.texts.js';

export const TOOL_TEXTS = {
  ...authTexts,
  ...browseTexts,
  ...collectionStatsTexts,
  ...collectionOverviewTexts,
  ...collectionTreeListTexts,
  ...collectionsTexts,
  ...compendiumTexts,
  ...contentCountTexts,
  ...contentSearchManyTexts,
  ...collectionArgTexts,
  ...sharedTexts,
  ...contentSearchTexts,
  ...contentTextTexts,
  ...curationCollectionsTexts,
  ...curationCompendiumTexts,
  ...curationContentTexts,
  ...curationUpdateManyTexts,
  ...curationAddManyTexts,
  ...curationRemoveManyTexts,
  ...curationSubmitManyTexts,
  ...curationFulltextsTexts,
  ...curationTreeTexts,
  ...curationDeleteEmptyTexts,
  ...curationDecideTexts,
  ...curationDeleteTexts,
  ...curationDeleteOwnTexts,
  ...bapiFlowTexts,
  ...curationFieldsTexts,
  ...curationFulltextTexts,
  ...curationSuggestionsTexts,
  ...curationTopicPageTexts,
  ...findByUrlTexts,
  ...healthTexts,
  ...knowledgeTexts,
  ...nodeDetailsTexts,
  ...nodeRelationsTexts,
  ...profileParamsTexts,
  ...skillRegistryTexts,
  ...skillsTexts,
  ...topicPageContentTexts,
  ...topicPagesTexts,
  ...urlTextTexts,
  ...vocabularyTexts,
  ...wikipediaTexts,
} as const satisfies Record<string, string>;
