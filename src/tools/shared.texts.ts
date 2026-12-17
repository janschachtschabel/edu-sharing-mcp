/**
 * tools/shared.texts.ts - the sentences an error answer says beside its code.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so a profile's text layer can
 * reword any of them. The CODES are not here: they are part of the contract
 * (`services/failure-code.ts`) and no profile changes them.
 *
 * These are read when an error happens, inside a handler, so every layer is in
 * effect by then.
 */

export const sharedTexts = {
  'error.internal': 'Interner Fehler — die Einzelheiten stehen im Server-Protokoll, nicht in dieser Antwort.',
  'error.upstream_busy': 'Das Repository ist gerade ausgelastet. Bitte in {retryAfter} s erneut versuchen.',
  'missing.notice': 'Nicht geladen: {parts} — darüber sagt diese Antwort nichts; ein erneuter Versuch kann sie liefern.',
  'error.timeout': 'Das Repository hat nicht rechtzeitig geantwortet; ein erneuter Versuch kann helfen.',
};
