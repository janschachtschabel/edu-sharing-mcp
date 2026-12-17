/**
 * tools/curation/curation-fields.ts – the write surface a conversation can reach.
 *
 * Shared by the content tools and the suggestion tools: 13 base metadata fields
 * plus 14 quality fields, 27 parameters in all. A second copy is precisely how
 * a field gets added to one tool and forgotten in the other, and the two would then disagree about what may be
 * written — with no test able to notice, because each would pass on its own.
 *
 * This module maps tool parameters to repository properties. What those
 * properties ACCEPT is decided in `services/write/fields.ts`; nothing here
 * validates.
 */

import { sanitizeText } from '../../text/text-sanitize.js';
import { z } from 'zod';

import type { ParamMap } from './curation-shared.js';
import { toolText } from '../tool-text.js';
import { QUALITY_ASPECTS, qualityAspect, writeProperty, type Dimension, type QualityAspect } from '../../profile/profile.js';
import { contentTypeExamples } from '../profile-params.js';

/** `{ param: property }` for a writable dimension, nothing otherwise. */
function dimensionParam(param: string, name: Dimension): ParamMap {
  const property = writeProperty(name);
  return property ? { [param]: property } : {};
}

/** The tool parameters that write a subject dimension, with that dimension. */
const DIMENSION_PARAMS: ReadonlyArray<readonly [param: string, dimension: Dimension]> = [
  ['publisher', 'publisher'],
  ['licenseKey', 'license'],
  ['contentType', 'learningResourceType'],
  ['educationalContext', 'educationalContext'],
  ['discipline', 'discipline'],
  ['userRole', 'userRole'],
];

/** The tool parameter that writes each quality aspect. */
const QUALITY_PARAMS: Record<QualityAspect, string> = {
  correctness: 'qualityCorrectness',
  copyrightLaw: 'qualityCopyrightLaw',
  criminalLaw: 'qualityCriminalLaw',
  personalLaw: 'qualityPersonalLaw',
  protectionOfMinors: 'qualityProtectionOfMinors',
  didactics: 'qualityDidactics',
  language: 'qualityLanguage',
  medial: 'qualityMedial',
  neutralness: 'qualityNeutralness',
  transparentness: 'qualityTransparentness',
  dataPrivacy: 'qualityDataPrivacy',
  currentness: 'qualityCurrentness',
  login: 'qualityLogin',
  relevance: 'qualityRelevance',
};

/** The property a quality aspect is written to, or `undefined` where it may not be. */
function qualityWriteProperty(aspect: QualityAspect): string | undefined {
  const spec = qualityAspect(aspect);
  return spec?.write ? spec.property : undefined;
}

/** `{ param: property }` for every writable quality aspect, in `QUALITY_ASPECTS` order. */
function qualityParams(): ParamMap {
  return Object.fromEntries(QUALITY_ASPECTS.flatMap(aspect => {
    const property = qualityWriteProperty(aspect);
    return property ? [[QUALITY_PARAMS[aspect], property]] : [];
  }));
}

/**
 * The parameters that ADD to a multi-value field instead of replacing it, and
 * the property each adds to. Replacing stays the default; adding is its own
 * parameter, so a call always says which of the two it asked for. Only the
 * dimensions the profile lets be written have one.
 */
export const ADD_FIELDS: ParamMap = {
  ...dimensionParam('addDiscipline', 'discipline'),
  ...dimensionParam('addEducationalContext', 'educationalContext'),
  ...dimensionParam('addUserRole', 'userRole'),
};

/** The adding parameter of each replacing one, for the unwritable-parameter set below. */
const ADD_PARAMS: ReadonlyArray<readonly [param: string, dimension: Dimension]> = [
  ['addDiscipline', 'discipline'],
  ['addEducationalContext', 'educationalContext'],
  ['addUserRole', 'userRole'],
];

/**
 * Dimension and quality parameters the active profile does not let anyone
 * write. They are left out of the tools' schemas, and a value given for one
 * anyway is refused by `collectDesired` rather than dropped: a write that
 * silently leaves out a field reads as done.
 */
export const UNWRITABLE_PARAMS: ReadonlySet<string> = new Set([
  ...DIMENSION_PARAMS.filter(([, dimension]) => !writeProperty(dimension)).map(([param]) => param),
  ...ADD_PARAMS.filter(([, dimension]) => !writeProperty(dimension)).map(([param]) => param),
  ...QUALITY_ASPECTS.filter(aspect => !qualityWriteProperty(aspect)).map(aspect => QUALITY_PARAMS[aspect]),
]);

/**
 * The reason a call is refused for carrying keys the tool does not know, or
 * null when it carries none. A key the schema strips would otherwise vanish and
 * the call read as "no field to change". `known` is every key the tool accepts,
 * including the ones the profile hides (those are refused by name elsewhere).
 * A search-filter name that has a write counterpart is pointed at it.
 */
export function unknownKeysReason(params: Record<string, unknown>, known: Iterable<string>): string | null {
  const accepted = new Set(known);
  const unknown = Object.keys(params).filter(key => !accepted.has(key) && params[key] !== undefined);
  if (!unknown.length) return null;
  const writeName = new Map(DIMENSION_PARAMS.map(([param, dimension]) => [dimension as string, param]));
  const named = unknown.map(key => {
    const instead = writeName.get(key);
    return instead && instead !== key && accepted.has(instead) ? `„${sanitizeText(key)}“ (zum Schreiben: „${instead}“)` : `„${sanitizeText(key)}“`;
  });
  const offered = [...accepted].filter(key => !UNWRITABLE_PARAMS.has(key));
  return `Unbekannte${unknown.length === 1 ? 's Feld' : ' Felder'}: ${named.join(', ')} — ${unknown.length === 1 ? 'es wurde' : 'sie wurden'} nicht übernommen. `
    + `Zulässig sind: ${offered.join(', ')}.`;
}

/**
 * Tool parameter → repository property. The map is the whole write surface: a
 * property that is not named here cannot be reached from a conversation,
 * whatever the model asks for.
 */
export const CONTENT_FIELDS: ParamMap = {
  title: 'cclom:title',
  description: 'cclom:general_description',
  keywords: 'cclom:general_keyword',
  url: 'ccm:wwwurl',
  language: 'cclom:general_language',
  author: 'ccm:lifecyclecontributer_author',
  // The subject dimensions, where the profile lets them be written.
  ...dimensionParam('publisher', 'publisher'),
  ...dimensionParam('licenseKey', 'license'),
  licenseVersion: 'ccm:commonlicense_cc_version',
  ...dimensionParam('contentType', 'learningResourceType'),
  ...dimensionParam('educationalContext', 'educationalContext'),
  ...dimensionParam('discipline', 'discipline'),
  ...dimensionParam('userRole', 'userRole'),
  // The quality aspects the profile records and lets be written. Findings take
  // a MACHINE verdict only; `services/write/fields.ts` refuses the human one.
  ...qualityParams(),
};

/**
 * The property a quality aspect lives in, for its parameter description. Empty
 * where the profile does not record the aspect — its parameter is then hidden
 * (`UNWRITABLE_PARAMS`) and the description never shown.
 */
function aspectProperty(aspect: QualityAspect): string {
  return qualityAspect(aspect)?.property ?? '';
}

/**
 * Upper bound on keywords per call. Every caller-supplied array is bounded in
 * its schema (zod GHSA-mrhx-c7xc-m3w5: validating an oversized constrained
 * collection can exhaust memory); no real record carries anywhere near this.
 */
export const MAX_KEYWORDS = 100;

/** Labels one adding parameter takes in a call. */
const MAX_LABELS = 20;
const oneOrMany = () => z.union([z.string(), z.array(z.string()).min(1).max(MAX_LABELS)]).optional();

/**
 * The input schema of the adding parameters. Each takes one label or a list,
 * passes the same validation as its replacing sibling, and may not be given
 * together with it.
 */
export const addSchema = () => ({
  addDiscipline: oneOrMany().describe(toolText('curation.field.addDiscipline')),
  addEducationalContext: oneOrMany().describe(toolText('curation.field.addEducationalContext')),
  addUserRole: oneOrMany().describe(toolText('curation.field.addUserRole')),
});

/** The 27 metadata parameters, shared by the update and the create tool. */
export const fieldSchema = () => ({
  title: z.string().optional().describe(toolText('curation.field.title')),
  description: z.string().optional().describe(toolText('curation.field.description')),
  keywords: z.array(z.string()).max(MAX_KEYWORDS).optional()
    .describe(toolText('curation.field.keywords')),
  url: z.string().optional().describe(toolText('curation.field.url')),
  language: z.string().optional().describe(toolText('curation.field.language')),
  author: z.string().optional().describe(toolText('curation.field.author')),
  publisher: z.string().optional().describe(toolText('curation.field.publisher')),
  licenseKey: z.string().optional()
    .describe(toolText('curation.field.licenseKey')),
  licenseVersion: z.string().optional().describe(toolText('curation.field.licenseVersion')),
  contentType: oneOrMany().describe(toolText('curation.field.contentType', { examples: contentTypeExamples() })),
  educationalContext: oneOrMany().describe(toolText('curation.field.educationalContext')),
  discipline: oneOrMany().describe(toolText('curation.field.discipline')),
  userRole: oneOrMany().describe(toolText('curation.field.userRole')),

  qualityCorrectness: z.string().optional().describe(toolText('curation.field.qualityCorrectness', { property: aspectProperty('correctness'), verdict: toolText('curation.field.verdictSentence') })),
  qualityCopyrightLaw: z.string().optional().describe(toolText('curation.field.qualityCopyrightLaw', { property: aspectProperty('copyrightLaw'), verdict: toolText('curation.field.verdictSentence') })),
  qualityCriminalLaw: z.string().optional().describe(toolText('curation.field.qualityCriminalLaw', { property: aspectProperty('criminalLaw'), verdict: toolText('curation.field.verdictSentence') })),
  qualityPersonalLaw: z.string().optional().describe(toolText('curation.field.qualityPersonalLaw', { property: aspectProperty('personalLaw'), verdict: toolText('curation.field.verdictSentence') })),
  qualityProtectionOfMinors: z.string().optional().describe(toolText('curation.field.qualityProtectionOfMinors', { property: aspectProperty('protectionOfMinors'), verdict: toolText('curation.field.verdictSentence') })),
  qualityDidactics: z.string().optional().describe(toolText('curation.field.qualityDidactics', { property: aspectProperty('didactics'), scale: toolText('curation.field.scaleSentence') })),
  qualityLanguage: z.string().optional().describe(toolText('curation.field.qualityLanguage', { property: aspectProperty('language'), scale: toolText('curation.field.scaleSentence') })),
  qualityMedial: z.string().optional().describe(toolText('curation.field.qualityMedial', { property: aspectProperty('medial'), scale: toolText('curation.field.scaleSentence') })),
  qualityNeutralness: z.string().optional().describe(toolText('curation.field.qualityNeutralness', { property: aspectProperty('neutralness'), scale: toolText('curation.field.scaleSentence') })),
  qualityTransparentness: z.string().optional().describe(toolText('curation.field.qualityTransparentness', { property: aspectProperty('transparentness'), scale: toolText('curation.field.scaleSentence') })),
  qualityDataPrivacy: z.string().optional().describe(toolText('curation.field.qualityDataPrivacy', { property: aspectProperty('dataPrivacy'), scale: toolText('curation.field.scaleSentence') })),
  qualityCurrentness: z.string().optional().describe(toolText('curation.field.qualityCurrentness', { property: aspectProperty('currentness'), scale: toolText('curation.field.scaleSentence') })),
  qualityLogin: z.string().optional().describe(toolText('curation.field.qualityLogin', { property: aspectProperty('login') })),
  qualityRelevance: z.string().optional().describe(toolText('curation.field.qualityRelevance', { property: aspectProperty('relevance') })),
});

/** The confirmation key every two-step curation tool takes. */
export const confirmTokenSchema = () => z.string().optional()
  .describe(toolText('curation.confirmToken'));
