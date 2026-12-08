/**
 * rest/skills.ts – Registry + raw loader for the AI-app "skills".
 *
 * A skill here is a self-contained Markdown instruction file that tells an AI
 * chat how to use this server's REST API for one job. The prompt launcher hands
 * a chat the *knowledge* (base URL + endpoints) and points it at these skills,
 * which the chat then loads by URL: `GET /api/skills` (list, each with an `id`)
 * → `GET /api/skills/<id>` (the raw Markdown).
 *
 * They are not the repository's skill records (`services/skills.ts`); they are
 * pages an instance writes about itself, so the catalogue comes from the
 * profile's page directory (`pages/skills/index.json`). An instance without one
 * has no catalogue, and both routes are absent.
 *
 * The id is only ever looked up in the loaded catalogue, and a catalogue file
 * name is a bare name inside that directory — the served path is never derived
 * from the request, so there is no directory traversal.
 */

import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { PROFILE } from '../profile/profile.js';
import { log } from '../server/logger.js';

export interface SkillMeta {
  /** Stable id used in the URL (`/api/skills/<id>`). */
  id: string;
  name: string;
  description: string;
  /** File beside the index — a catalogue constant, never from the request. */
  file: string;
}

const indexSchema = z.strictObject({
  skills: z.array(z.strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    description: z.string().min(1),
    // A bare file name: no separator, no leading dot, so it stays in the directory.
    file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/),
  })),
});

/**
 * The catalogue of `pagesDir`, read once. A directory without an index has no
 * catalogue; an index that does not parse is logged and treated the same, so a
 * broken file costs the two routes and not the server.
 */
export function loadSkillCatalogue(pagesDir: string | undefined): { dir: string; skills: SkillMeta[] } | null {
  if (!pagesDir) return null;
  const dir = join(pagesDir, 'skills');
  let text: string;
  try {
    text = readFileSync(join(dir, 'index.json'), 'utf8');
  } catch {
    return null;
  }
  try {
    return { dir, skills: indexSchema.parse(JSON.parse(text)).skills };
  } catch (err) {
    log.warn('REST skill catalogue is not valid and is not served', {
      file: join(dir, 'index.json'),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

let catalogue: ReturnType<typeof loadSkillCatalogue> | undefined;

function active(): { dir: string; skills: SkillMeta[] } | null {
  if (catalogue === undefined) catalogue = loadSkillCatalogue(PROFILE.pagesDir);
  return catalogue;
}

/** True when this instance serves a REST skill catalogue. */
export function hasSkillCatalogue(): boolean {
  return (active()?.skills.length ?? 0) > 0;
}

export interface SkillListEntry {
  id: string;
  name: string;
  description: string;
  /** Relative path to fetch the raw Markdown; resolve against the API base. */
  path: string;
}

/** The public skill catalogue (no file paths leak). */
export function listSkills(): SkillListEntry[] {
  return (active()?.skills ?? []).map(({ id, name, description }) => ({
    id,
    name,
    description,
    path: `/api/skills/${id}`,
  }));
}

/** Load a skill's raw Markdown by id, or `null` for an unknown/unreadable id. */
export async function loadSkillMarkdown(id: string): Promise<string | null> {
  const loaded = active();
  const meta = loaded?.skills.find(s => s.id === id);
  if (!loaded || !meta) return null;
  try {
    return await readFile(join(loaded.dir, meta.file), 'utf8');
  } catch {
    return null;
  }
}
