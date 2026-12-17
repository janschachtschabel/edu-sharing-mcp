/**
 * server/capabilities.ts – which tools and optional parameters an instance
 * offers, decided by what it has: the blocks its metadata profile declares and
 * the services the operator configured.
 *
 * A tool that needs a capability the instance lacks is not listed at all. It
 * could only ever answer "not available here", and a model that sees it will
 * call it — on stock edu-sharing every skill or collection-text call would end
 * in that sentence. The same holds for an optional parameter that switches on
 * an enrichment: `includeCompendium` on an instance without a collection text
 * is a request the server can only ignore.
 *
 * The rule lives here ONCE, as a table keyed by tool or parameter name. Tools
 * are filtered in the registration seam every tool passes through
 * (`apps/tool-defaults.ts`), beside the operator's `DISABLED_TOOLS`;
 * parameters through `profileParams` (`tools/profile-params.ts`), which hides
 * them the same way it hides a dimension filter the repository refuses.
 *
 * A tool not named in the table needs nothing beyond the repository itself.
 */

import { PROFILE, collectionTextConfigured, collectionTextWritable, dimension, skillMarker, sourceUrlSearchable, type Profile } from '../profile/profile.js';
import { TEXT_EXTRACTION_URL } from '../repo/repo-config.js';
import { allowedFlows } from '../services/bapi/jobs.js';
import { isToolDisabled } from './disabled-tools.js';

/** What an instance has, as far as the tool surface depends on it. */
export interface Capabilities {
  /** The profile marks skill and registry records (`skills`). */
  skills: boolean;
  /** The profile names a collection running text (`collections.text`). */
  collectionText: boolean;
  /** …and has measured that writing it holds (`collections.text.write`). */
  collectionTextWrite: boolean;
  /** The profile has a publisher dimension to count. */
  publisher: boolean;
  /** A text-extraction service is configured. */
  textExtraction: boolean;
  /** The encyclopedia lookup was not switched off by the operator. */
  wikipedia: boolean;
  /** The metadata set accepts a source address as a search criterion (`search.sourceUrl`). */
  sourceUrlSearch: boolean;
  /** The operator released at least one b-api flow (`BAPI_FLOWS`). */
  bapiFlows: boolean;
}

/** The capabilities of a profile together with this process's configuration. */
export function capabilitiesOf(
  profile: Profile = PROFILE,
  config: { textExtractionUrl?: string; isDisabled?: (name: string) => boolean; bapiFlows?: string } = {},
): Capabilities {
  const isDisabled = config.isDisabled ?? isToolDisabled;
  return {
    skills: !!skillMarker(profile),
    collectionText: collectionTextConfigured(profile),
    collectionTextWrite: collectionTextWritable(profile),
    publisher: !!dimension('publisher', profile),
    textExtraction: !!(config.textExtractionUrl ?? TEXT_EXTRACTION_URL),
    wikipedia: !isDisabled('get_wikipedia_summary'),
    sourceUrlSearch: sourceUrlSearchable(profile),
    // The b-api is no part of the profile: a repository either runs its proxy
    // or not, and only the operator knows which flows a person may start here.
    bapiFlows: allowedFlows(config.bapiFlows ?? process.env['BAPI_FLOWS']).size > 0,
  };
}

export type Capability = keyof Capabilities;

/** The capability each tool needs; a tool not named needs none. */
const TOOL_NEEDS: Readonly<Record<string, Capability>> = {
  search_skill: 'skills',
  get_skill_for_task: 'skills',
  get_skill: 'skills',
  get_skill_registry: 'skills',
  get_collection_text: 'collectionText',
  update_collection_text: 'collectionTextWrite',
  lookup_publishers: 'publisher',
  get_url_text: 'textExtraction',
  find_content_by_url: 'sourceUrlSearch',
  list_flows: 'bapiFlows',
  flow_status: 'bapiFlows',
  cancel_flow: 'bapiFlows',
  start_flow: 'bapiFlows',
};

/**
 * The capability each optional parameter needs, whichever tool carries it. A
 * parameter name means the same thing on every tool that has it, which is what
 * lets one table serve them all.
 */
const PARAM_NEEDS: Readonly<Record<string, Capability>> = {
  includeCompendium: 'collectionText',
  includeSkillRegistry: 'skills',
  skillContext: 'skills',
  includeWikipedia: 'wikipedia',
};

/** The capability the optional parameter `name` needs, if any. */
export function paramCapability(name: string): Capability | undefined {
  return PARAM_NEEDS[name];
}

/** True when the instance can serve the tool `name`. */
export function toolAvailable(name: string, caps: Capabilities = capabilitiesOf()): boolean {
  const need = TOOL_NEEDS[name];
  return !need || caps[need];
}

/** The names among `params` whose capability the instance lacks. */
export function unavailableParams(params: Iterable<string>, caps: Capabilities = capabilitiesOf()): string[] {
  return [...params].filter(p => {
    const need = PARAM_NEEDS[p];
    return need !== undefined && !caps[need];
  });
}
