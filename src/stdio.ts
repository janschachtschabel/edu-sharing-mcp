/**
 * stdio.ts – Entry point for stdio transport (Docker / local CLI usage).
 * Run: REPOSITORY_URL=https://repository.example.org/edu-sharing \
 *        node dist/stdio.js
 */

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpServer } from './server.js';
import { requireRepositoryUrl } from './repo/repo-config.js';
import { requireProfile } from './profile/profile.js';
import { logFlowConfig } from './services/bapi/jobs.js';
import { applyProfileTexts } from './profile/profile-texts.js';
import { startVocabularyDriftCheck } from './profile/profile-snapshot.js';
import { verifyConfiguredCredential } from './auth/identity.js';
import { startSkillRegistryCache } from './services/skill-registry-cache.js';
import { log } from './server/logger.js';

async function main(): Promise<void> {
  // No repository, no server: there is deliberately no built-in target. A
  // profile that does not load stops it too, rather than serving another
  // instance's field names.
  requireRepositoryUrl();
  requireProfile();
  logFlowConfig();
  // Before createMcpServer: the first tool text lookup seals the layers.
  applyProfileTexts();
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Same one-off credential check as the HTTP entry point. Logs go to stderr
  // (see logger.ts), so this cannot corrupt the stdout JSON-RPC framing.
  void verifyConfiguredCredential();
  // Keeps each collection's skill catalogue warm in the background. Returns at
  // once and its timer is unref'd, so this neither delays the first request nor
  // keeps the process alive after stdin closes.
  startSkillRegistryCache();
  // Compares the profile's vocabulary snapshot with the repository once and
  // logs differences; the snapshot stays in effect either way.
  startVocabularyDriftCheck();
  // Server runs until stdin closes
}

main().catch(err => {
  log.error('fatal error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
