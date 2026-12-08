/**
 * tools/profile-params.texts.ts - the names of the subject dimensions, as tool
 * descriptions list the filters a repository offers (`profile-params.ts`).
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `profile.label.<dimension>`, and the notice a call gets when it
 * asks for an enrichment the repository cannot serve
 * (`profile.unsupportedParam`, `profile.capability.<capability>`).
 */

export const profileParamsTexts = {
  'profile.label.discipline': 'Fach',
  'profile.label.educationalContext': 'Stufe',
  'profile.label.userRole': 'Zielgruppe',
  'profile.label.learningResourceType': 'Medientyp',
  'profile.label.publisher': 'Anbieter',
  'profile.label.license': 'Lizenz',
  'profile.unsupportedParam':
    '⚠ {param} wird auf diesem Repository nicht unterstützt ({feature}); der Wert wurde ignoriert.',
  'profile.capability.collectionText': 'es führt keine redaktionellen Sammlungstexte',
  'profile.capability.skills': 'es führt keine freigegebenen Skills',
  'profile.capability.wikipedia': 'die Wikipedia-Anreicherung ist abgeschaltet',
};
