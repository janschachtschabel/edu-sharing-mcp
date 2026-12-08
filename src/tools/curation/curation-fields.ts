/**
 * tools/curation/curation-fields.ts – the write surface a conversation can reach.
 *
 * Extracted from `curation-content.ts` when the suggestion tools needed the same
 * thirteen fields. A second copy is precisely how a field gets added to one tool
 * and forgotten in the other, and the two would then disagree about what may be
 * written — with no test able to notice, because each would pass on its own.
 *
 * This module maps tool parameters to repository properties. What those
 * properties ACCEPT is decided in `services/write/fields.ts`; nothing here
 * validates.
 */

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
 * Dimension and quality parameters the active profile does not let anyone
 * write. They are left out of the tools' schemas, and a value given for one
 * anyway is refused by `collectDesired` rather than dropped: a write that
 * silently leaves out a field reads as done.
 */
export const UNWRITABLE_PARAMS: ReadonlySet<string> = new Set([
  ...DIMENSION_PARAMS.filter(([, dimension]) => !writeProperty(dimension)).map(([param]) => param),
  ...QUALITY_ASPECTS.filter(aspect => !qualityWriteProperty(aspect)).map(aspect => QUALITY_PARAMS[aspect]),
]);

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

/** The 27 metadata parameters, shared by the update and the create tool. */
export const fieldSchema = () => ({
  title: z.string().optional().describe(toolText('curation.field.title')),
  description: z.string().optional().describe(toolText('curation.field.description')),
  keywords: z.array(z.string()).optional()
    .describe(toolText('curation.field.keywords')),
  url: z.string().optional().describe(toolText('curation.field.url')),
  language: z.string().optional().describe(toolText('curation.field.language')),
  author: z.string().optional().describe(toolText('curation.field.author')),
  publisher: z.string().optional().describe(toolText('curation.field.publisher')),
  licenseKey: z.string().optional()
    .describe(toolText('curation.field.licenseKey')),
  licenseVersion: z.string().optional().describe(toolText('curation.field.licenseVersion')),
  contentType: z.string().optional().describe(toolText('curation.field.contentType', { examples: contentTypeExamples() })),
  educationalContext: z.string().optional().describe(toolText('curation.field.educationalContext')),
  discipline: z.string().optional().describe(toolText('curation.field.discipline')),
  userRole: z.string().optional().describe(toolText('curation.field.userRole')),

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
