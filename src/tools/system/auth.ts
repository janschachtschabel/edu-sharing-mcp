/**
 * tools/system/auth.ts – auth_status: which rights is this server calling with?
 *
 * Always registered, because "no authentication at all" is a legitimate answer
 * and the question is worth answering in every deployment. It reports the
 * resolved MODE, and — separately — whether that mode actually WORKS. Those are
 * two different facts and are reported as two fields: credentials that the
 * repository rejects leave the server configured but unable to answer anything
 * (every upstream call is 401), which nothing in a normal reply reveals.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { currentCredential } from '../../auth/credential.js';
import { checkIdentity } from '../../auth/identity.js';
import { registerMcpTool } from '../../apps/register.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import { toolError } from '../shared.js';
import { toolText } from '../tool-text.js';
import { REPOSITORY_NAME } from '../../server/server-identity.js';

/** The rung of the credential chain a call currently resolves to. */
export const authStatusSchema = z.object({
  /** `anonymous` = public data only; `service` = one shared account for everyone. */
  mode: z.enum(['anonymous', 'service', 'user']),
  /** Whether the repository actually recognises us as that identity. */
  authenticated: z.boolean(),
  /** Configured identity (never the secret); absent in anonymous mode. */
  configuredAs: z.string().optional(),
  /** What edu-sharing reports back — `esguest` when we are nobody. */
  authority: z.string().nullable(),
  displayName: z.string().optional(),
});

export function registerAuthTools(server: McpServer): void {
  registerMcpTool(server, {
    name: 'auth_status',
    title: toolText('auth_status.title'),
    description: toolText('auth_status.description'),
    inputSchema: {},
    outputSchema: authStatusSchema,
    annotations: { readOnlyHint: true },
    handler: async () => {
      try {
        const cred = currentCredential();
        const identity = await checkIdentity();
        const mode = cred ? cred.source : 'anonymous';

        // In per-user mode the label is caller-supplied (everything before the
        // colon in their Basic header), so it is foreign text in model-facing
        // output and gets the same treatment as a publisher title.
        // A name of nothing but control characters sanitizes to "", and empty
        // quotes in the message would read like a bug rather than a fact.
        const label = cred ? (sanitizeText(cred.label) || 'ohne lesbaren Namen') : '';

        const payload = {
          mode,
          authenticated: identity.authenticated,
          ...(cred ? { configuredAs: label } : {}),
          authority: identity.authority,
          ...(identity.displayName ? { displayName: identity.displayName } : {}),
        };

        const text = !cred
          ? `Zugriff ohne Anmeldung: es werden ausschließlich öffentlich sichtbare Inhalte aus ${REPOSITORY_NAME} gelesen.`
          : identity.authenticated
            ? `Angemeldet als „${identity.displayName || identity.authority}“ (${mode === 'service' ? 'gemeinsames Dienstkonto' : 'persönliches Konto'}). Die Ergebnisse folgen den Rechten dieses Kontos.`
            : `Es sind Zugangsdaten für „${label}“ hinterlegt, aber ${REPOSITORY_NAME} akzeptiert sie nicht (${identity.authority ?? 'abgelehnt oder Repository nicht erreichbar'}). Solange das so ist, schlagen alle Abfragen fehl — es kommen nicht nur weniger Inhalte, sondern keine. Bitte die Zugangsdaten prüfen; ohne hinterlegte Zugangsdaten liest der Server wieder öffentliche Inhalte.`;

        return { content: [{ type: 'text' as const, text }], structuredContent: payload };
      } catch (err) {
        return toolError('Fehler beim Ermitteln des Anmeldestatus', err);
      }
    },
  });
}
