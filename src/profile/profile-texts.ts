/**
 * profile-texts.ts – applies a profile's `texts` as a layer over the tool text catalog.
 *
 * A metadata set may want a tool described in its own words: other example
 * media, another name for a subject dimension, a hint that only holds there.
 * The profile carries those texts keyed like the base catalog, and this module
 * hands them to `registerTextLayer`, which refuses an unknown key and a
 * placeholder the base text does not have. The refusal is re-thrown with the
 * profile named, because the operator fixes the profile file, not the catalog.
 *
 * Kept apart from `profile.ts` so that module stays a leaf: the catalog imports
 * every tool module's texts, and the config modules that read the profile must
 * not pull those in.
 *
 * Called by the entry points after `requireProfile` and before the first
 * server is created — `toolText` seals the layers on its first lookup.
 */

import { registerTextLayer } from '../tools/tool-text.js';
import { PROFILE, type Profile } from './profile.js';

/** Registers the profile's texts. A profile without texts registers nothing. */
export function applyProfileTexts(profile: Profile = PROFILE): void {
  const texts = profile.texts;
  if (!Object.keys(texts).length) return;
  try {
    registerTextLayer(texts);
  } catch (err) {
    throw new Error(
      `Profil "${profile.id}": texts ist ungültig: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}
