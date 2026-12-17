/**
 * tools/profile-params.ts – which subject-dimension and optional parameters a
 * tool offers, decided by the active metadata profile and the instance's
 * capabilities.
 *
 * A parameter for a dimension the repository cannot filter on (or write) is
 * left out of the tool's schema: a model that sees `discipline` will use it,
 * and on a repository whose search refuses that criterion every such call
 * returns a notice instead of a narrower result. The names removed are handed
 * to `registerMcpTool` as `hiddenParams`, which keeps the input object open for
 * them — a client that sends one anyway (an older tool list, a hand-written
 * call) still reaches the handler, and the handler's existing path says why it
 * had no effect (`buildFilterCriteria` → `unsupported`, `collectDesired` →
 * refused) instead of the key vanishing in schema validation.
 *
 * The labels a description lists come from the same decision, so a description
 * never names a filter the schema does not offer.
 */

import type { z } from 'zod';

import {
  DIMENSIONS, PROFILE, facetDimensions, filterProperty, vocabTable,
  type Dimension, type Profile,
} from '../profile/profile.js';
import { listVocab } from '../vocabs/vocabs.js';
import { capabilitiesOf, paramCapability, unavailableParams, type Capabilities, type Capability } from '../server/capabilities.js';
import { toolText } from './tool-text.js';

/** An input shape with the parameters the profile removed, named. */
export interface ProfiledSchema {
  inputSchema: z.ZodRawShape;
  hiddenParams: string[];
}

function isDimension(name: string): name is Dimension {
  return (DIMENSIONS as readonly string[]).includes(name);
}

/** `shape` without the parameters in `hidden`, key order otherwise kept. */
export function hideParams(shape: z.ZodRawShape, hidden: Iterable<string>): ProfiledSchema {
  const names = new Set(hidden);
  const kept = Object.entries(shape).filter(([key]) => !names.has(key));
  return {
    inputSchema: Object.fromEntries(kept),
    hiddenParams: Object.keys(shape).filter(key => names.has(key)),
  };
}

/**
 * `shape` without the parameters this instance cannot honour:
 *
 *   - a FILTER parameter (its name is a dimension id) the profile does not let
 *     callers use, and `includeFacets` when there is no facet dimension at all,
 *     since it could only return nothing;
 *   - an optional parameter whose capability the instance lacks
 *     (`server/capabilities.ts`) — `includeCompendium` without a collection
 *     text, `skillContext` without skill markers, and so on.
 */
export function profileParams(
  shape: z.ZodRawShape,
  profile: Profile = PROFILE,
  caps: Capabilities = capabilitiesOf(profile),
): ProfiledSchema {
  const hidden = Object.keys(shape).filter(key =>
    (isDimension(key) && !filterProperty(key, profile))
    || (key === 'includeFacets' && facetDimensions(profile).length === 0));
  return hideParams(shape, [...hidden, ...unavailableParams(Object.keys(shape), caps)]);
}

/** The dimensions of `among`, in that order, that the profile lets callers filter on. */
export function filterableAmong(among: readonly Dimension[], profile: Profile = PROFILE): Dimension[] {
  return among.filter(name => filterProperty(name, profile));
}

/**
 * Each dimension's label, looked up when asked for — never at module load, or
 * a text layer registered later could not replace it.
 */
const LABELS: Record<Dimension, () => string> = {
  discipline: () => toolText('profile.label.discipline'),
  educationalContext: () => toolText('profile.label.educationalContext'),
  userRole: () => toolText('profile.label.userRole'),
  learningResourceType: () => toolText('profile.label.learningResourceType'),
  publisher: () => toolText('profile.label.publisher'),
  license: () => toolText('profile.label.license'),
};

/** The German label of a dimension, as descriptions list it. */
export function dimensionLabel(name: Dimension): string {
  return LABELS[name]();
}

/**
 * The facet dimensions of the profile as a `/`-joined list of ids — the keys
 * `_queryMeta.facets` carries.
 */
export function facetList(profile: Profile = PROFILE): string {
  return facetDimensions(profile).map(f => f.name).join('/');
}

/**
 * Whether the discipline facet can resolve a university subject into a filter
 * value: it needs both the facet and the filter.
 */
export function disciplineFacetFilters(profile: Profile = PROFILE): boolean {
  return !!filterProperty('discipline', profile)
    && facetDimensions(profile).some(f => f.name === 'discipline');
}

/** Content-type labels worth naming as examples, most familiar first. */
const CONTENT_TYPE_EXAMPLES = ['Arbeitsblatt', 'Video', 'Übung', 'Abbildung'];

/**
 * Two content-type labels the active vocabulary actually holds, quoted for a
 * parameter description (filter or write). An example the vocabulary lacks is
 * one a model copies and the label then resolves to nothing — stock
 * edu-sharing has neither "Arbeitsblatt" nor "Video". Falls back to the
 * vocabulary's first labels.
 */
export function contentTypeExamples(separator = ' oder '): string {
  const table = vocabTable('learningResourceType');
  const labels = table ? listVocab(table).map(e => e.label) : [];
  const preferred = CONTENT_TYPE_EXAMPLES.filter(l => labels.includes(l));
  const picked = [...preferred, ...labels.filter(l => !preferred.includes(l))].slice(0, 2);
  return picked.length ? picked.map(l => `"${l}"`).join(separator) : '"Video"';
}

/** What the instance lacks, in the words of the notice (`profile.capability.*`). */
function featureText(capability: Capability): string {
  switch (capability) {
    case 'collectionText': return toolText('profile.capability.collectionText');
    case 'skills': return toolText('profile.capability.skills');
    case 'wikipedia': return toolText('profile.capability.wikipedia');
    default: return capability;
  }
}

/**
 * The notice for enrichment parameters a call asked for although the instance
 * lacks their capability, or `null` when there is none.
 *
 * Such a parameter is hidden from the schema (`profileParams`), but the input
 * object stays open, so a client following an instruction written for another
 * instance still sends it — and unlike a filter, which `buildFilterCriteria`
 * reports, an enrichment has no handler path that would notice. Only a value
 * that asks for something counts: `false`, an empty string and an absent key
 * ask for nothing.
 */
export function unsupportedParamNotice(
  args: unknown,
  hiddenParams: readonly string[],
  caps: Capabilities = capabilitiesOf(),
): string | null {
  const lines = unsupportedParamNotices(args, hiddenParams, caps).map(({ param, capability }) =>
    toolText('profile.unsupportedParam', { param, feature: featureText(capability) }));
  return lines.length ? lines.join('\n') : null;
}

/** Code of a notice for a parameter whose capability the instance lacks. */
export const CAPABILITY_MISSING = 'capability_missing';

/** One ignored enrichment parameter, as `structuredContent.notices` carries it. */
export interface CapabilityNotice {
  code: typeof CAPABILITY_MISSING;
  param: string;
  capability: Capability;
}

/**
 * The parameters behind `unsupportedParamNotice`, one entry each — the same
 * selection, so the text block and `structuredContent.notices` cannot name
 * different parameters.
 */
export function unsupportedParamNotices(
  args: unknown,
  hiddenParams: readonly string[],
  caps: Capabilities = capabilitiesOf(),
): CapabilityNotice[] {
  if (hiddenParams.length === 0 || !args || typeof args !== 'object') return [];
  const asked = hiddenParams.filter(p => {
    const v = (args as Record<string, unknown>)[p];
    return v !== undefined && v !== null && v !== false && v !== '';
  });
  return unavailableParams(asked, caps).map(param =>
    ({ code: CAPABILITY_MISSING, param, capability: paramCapability(param)! }));
}

/**
 * `args` without the hidden enrichment parameters whose capability the
 * instance lacks — what the handler is given, so the notice's "der Wert wurde
 * ignoriert" holds by construction. The open input object would otherwise pass
 * such a value on, and the enrichment would run anyway: a Wikipedia lookup the
 * operator switched off, or reads for a collection text the profile does not
 * define. Hidden FILTER parameters are left in place, because
 * `buildFilterCriteria` reports them as `unsupported` and needs to see them.
 */
export function withoutUnavailableParams(
  args: unknown,
  hiddenParams: readonly string[],
  caps: Capabilities = capabilitiesOf(),
): unknown {
  if (hiddenParams.length === 0 || !args || typeof args !== 'object') return args;
  const drop = unavailableParams(hiddenParams.filter(p => p in args), caps);
  if (drop.length === 0) return args;
  const served = { ...(args as Record<string, unknown>) };
  for (const p of drop) delete served[p];
  return served;
}
