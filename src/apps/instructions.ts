/**
 * apps/instructions.ts – The MCP server `instructions` block: cross-tool
 * guidance the model reads once (advertised at initialize). The first
 * paragraph is self-contained (the token-efficient fast path) so it stays
 * useful even if a host truncates. Model-facing → English.
 */

import { filterProperty, type Dimension, type Profile, PROFILE } from '../profile/profile.js';
import { DEFAULT_REPOSITORY_NAME, REPOSITORY_ALIASES, REPOSITORY_NAME } from '../server/server-identity.js';
import { DISABLE_SKILL_SEARCH, SKILL_TOOL_MODE } from '../repo/repo-config.js';
import { isToolDisabled } from '../server/disabled-tools.js';
import { capabilitiesOf, toolAvailable, unavailableParams, type Capabilities } from '../server/capabilities.js';
import { skillFinderName, type SkillFinder, type SkillToolMode } from '../tools/skills/skills.js';
import { MUTATING_TOOLS } from '../tools/curation/curation-tools.js';

/** What the search filters for medium, level and subject are called in a request, in that order. */
const FILTER_NOUNS: ReadonlyArray<readonly [Dimension, string]> = [
  ['learningResourceType', 'medium'],
  ['educationalContext', 'level'],
  ['discipline', 'subject'],
];

/**
 * The instruction to name the medium as a filter — only where the profile
 * offers one; elsewhere it would send the model to a parameter it cannot see.
 */
export function mediumAsFilter(profile: Profile = PROFILE): string {
  return filterProperty('learningResourceType', profile)
    ? ' — and name the medium as a filter rather than picking another tool'
    : '';
}

/**
 * Which part of a request belongs in which filter, for the filters the profile
 * offers ("Medium, level and subject belong in …"); empty when it offers none.
 */
export function filterGuidance(profile: Profile = PROFILE): string {
  const offered = FILTER_NOUNS.filter(([name]) => filterProperty(name, profile));
  if (!offered.length) return '';
  const nouns = offered.map(([, noun]) => noun);
  const subject = nouns.length === 1 ? nouns[0]! : `${nouns.slice(0, -1).join(', ')} and ${nouns.at(-1)}`;
  const verb = nouns.length === 1 ? 'belongs' : 'belong';
  return ` ${subject[0]!.toUpperCase()}${subject.slice(1)} ${verb} in ${offered.map(([name]) => name).join(' / ')}.`;
}

/**
 * The opening sentence: which repository this server is, under every name its
 * users call it. Name and aliases are deployment settings (`REPOSITORY_NAME`,
 * `REPOSITORY_ALIASES`); with neither set the sentence names the software only.
 *
 * The alias clause is not decoration. Users call a repository by several names
 * (WirLernenOnline, WLO, openeduhub), and a request naming one that appears
 * nowhere in the surface matches nothing — so "leg das bei WirLernenOnline an"
 * went unanswered until the names were listed here once, rather than in every
 * write-tool description.
 */
export function repositoryIntro(name: string = REPOSITORY_NAME, aliases: readonly string[] = REPOSITORY_ALIASES): string {
  const named = name !== DEFAULT_REPOSITORY_NAME;
  const subject = named
    ? `This server gives access to ${name}, an edu-sharing repository of teaching material`
    : 'This server gives access to an edu-sharing repository of teaching material';
  if (!aliases.length) return `${subject}.`;
  const list = aliases.length === 1 ? aliases[0]! : `${aliases.slice(0, -1).join(', ')} or ${aliases.at(-1)}`;
  return `${subject}, also called ${list}; all these names mean this server.`;
}

/** The skill tools this deployment registers, as far as the instructions name them. */
export interface SkillTools {
  /** `get_skill_registry` is registered. */
  registry: boolean;
  /** The repository-wide skill finder that is registered, if any. */
  finder: SkillFinder;
}

/**
 * Which skill tools exist here: the finder the skill mode registers
 * (`skillFinderName`, the rule the tool registration follows), minus whatever
 * `DISABLED_TOOLS` removes and whatever the instance cannot serve (no skill
 * markers in the profile). Parameters exist for tests.
 */
export function skillTools(
  mode: SkillToolMode = SKILL_TOOL_MODE,
  disableSearch: boolean = DISABLE_SKILL_SEARCH,
  disabled: (name: string) => boolean = name => isToolDisabled(name) || !toolAvailable(name),
): SkillTools {
  const finder = skillFinderName(mode, disableSearch);
  return {
    registry: !disabled('get_skill_registry'),
    finder: finder && !disabled(finder) ? finder : null,
  };
}

/**
 * The paragraph on skills, naming only the skill tools that are registered.
 * Server instructions are read once and apply to every tool, so a tool named
 * here that the deployment switched off is a step the model is told to take and
 * cannot. With neither tool there is no paragraph at all.
 */
export function skillParagraph({ registry, finder }: SkillTools): string {
  const ask = 'ask when the task is about how to work with a collection, not merely what is in it.';
  if (registry && finder) {
    return `\nWorking with a COLLECTION? Its editors may declare which skills (prepared work instructions) apply to it. get_skill_registry with the collection's nodeId answers that; ${finder} finds skills independently of any collection. Neither is looked up automatically — ${ask}`;
  }
  if (registry) {
    return `\nWorking with a COLLECTION? Its editors may declare which skills (prepared work instructions) apply to it. get_skill_registry with the collection's nodeId answers that. It is not looked up automatically — ${ask}`;
  }
  if (finder) {
    return `\nSkills (prepared work instructions) exist for some tasks; ${finder} finds them. They are not looked up automatically — ask when the task is about how to do something, not merely what to find.`;
  }
  return '';
}

/**
 * Whether this deployment registers at least one tool that changes records:
 * `DISABLED_TOOLS` can remove all of them, and a capability can remove one
 * (`update_collection_text` without a collection text). Parameter for tests.
 */
export function writeToolsOffered(
  disabled: (name: string) => boolean = name => isToolDisabled(name) || !toolAvailable(name),
): boolean {
  return MUTATING_TOOLS.some(name => !disabled(name));
}

/**
 * What the server can do, as the sentence after the repository's name says it.
 * The write half is there only where a write tool is registered: instructions
 * apply to every tool, and promising create/edit/delete over a deployment that
 * switched every write tool off sends the model after tools it cannot call.
 */
export function abilitySentence(writes: boolean): string {
  return writes
    ? "It can both READ and, with a login, CHANGE records: search and browse, read a material's own text, and create/edit/file/delete records and collections (the write tools; each previews first and writes only on a second, confirmed call)."
    : "It READS records: search and browse, and read a material's own text.";
}

/** The `search_all` enrichments, in the order the instructions name them. */
const ENRICHMENTS = ['includeWikipedia', 'includeCompendium', 'includeTopicPageContent', 'includeTextContent'] as const;

/**
 * The enrichments `search_all` offers on this instance, `/`-joined. Built from
 * the same rule that hides the parameters (`server/capabilities.ts`), so the
 * instructions never name one the schema does not carry.
 */
export function enrichmentList(caps: Capabilities = capabilitiesOf()): string {
  const missing = new Set(unavailableParams(ENRICHMENTS, caps));
  return ENRICHMENTS.filter(p => !missing.has(p)).join(' / ');
}

/**
 * The whole instructions block. Fast path first — a host may truncate, and each
 * tool's own description carries its detail. Model-facing → English, except the
 * German trigger words, which are the point: they are quoted as the user would
 * type them. Pinned by `tests/tools/tool-descriptions.test.ts`.
 */
export function serverInstructions(
  profile: Profile = PROFILE,
  name: string = REPOSITORY_NAME,
  aliases: readonly string[] = REPOSITORY_ALIASES,
  skills: SkillTools = skillTools(),
  caps: Capabilities = capabilitiesOf(profile),
  writes: boolean = writeToolsOffered(),
): string {
  return `${repositoryIntro(name, aliases)} ${abilitySentence(writes)}

Anything a teacher asks for in everyday words belongs here, not in a web search: "ein Video zu Bruchrechnung", "Medien zum Klimawandel", "ein Arbeitsblatt", "Material für Klasse 7", "eine Unterrichtsstunde zu …". Call search_all ONCE — materials, collections and topic pages together${mediumAsFilter(profile)}. Put only the TOPIC in "query": the repository ANDs every word, so "Unterrichtsstunde zur Französischen Revolution" finds nothing where "Französische Revolution" finds plenty.${filterGuidance(profile)} Enrich in the SAME call (${enrichmentList(caps)}).
Asked for ONE material's own text — summarize, simplify, build exercises? get_content_text with its nodeId; one already in the conversation is enough.${skillParagraph(skills)}

ALWAYS carry a result's URL and nodeId into your answer, written out and linked. They are in every record; a user cannot open or cite what you paraphrase away.`;
}

/** The instructions this process announces at initialize. */
export const SERVER_INSTRUCTIONS = serverInstructions();
