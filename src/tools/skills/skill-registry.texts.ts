/**
 * tools/skills/skill-registry.texts.ts - the words the tools of `skill-registry.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const skillRegistryTexts = {
  'get_skill_registry.param.collectionId':
    'nodeId der Inhaltssammlung, deren Skill-Registry gelesen werden soll.',
  'get_skill_registry.param.context':
    'Nur die Skills eines Arbeitszusammenhangs (Überschrift im Registry-Dokument, z. B. „Redaktionsumgebung" oder „Redaktionsumgebung/Qualität"). Ohne Angabe oder mit "all": alles. Ein Kontext-Aufruf ist kürzer und schneller. Passt der Name nicht, kommt trotzdem die vollständige Antwort samt Liste der vorhandenen Kontexte — nie ein Fehler.',
  // Two variants: with a repository-wide skill finder registered, and without.
  'get_skill_registry.description.withFinder':
    `Nennt die Skills, die für EINE Inhaltssammlung freigegeben sind — die Antwort auf „welche Skills
gelten hier", „was darf ich für diese Sammlung verwenden". Die Sammlung führt dazu ein
Registry-Dokument; dieses Werkzeug liest es und liefert den Katalog (Titel, nodeId, Beschreibung,
Keywords) plus den Registry-Text mit den Verwendungshinweisen der Redaktion. Die Anleitungen selbst
kommen NICHT mit — dafür danach \`get_skill\` mit der nodeId. Abgrenzung: \`{finder}\` sucht Skills im ganzen Repository, unabhängig von einer Sammlung; dieses Werkzeug beantwortet, was für diese eine Sammlung vorgesehen ist.`,
  'get_skill_registry.description.withoutFinder':
    `Nennt die Skills, die für EINE Inhaltssammlung freigegeben sind — die Antwort auf „welche Skills
gelten hier", „was darf ich für diese Sammlung verwenden". Die Sammlung führt dazu ein
Registry-Dokument; dieses Werkzeug liest es und liefert den Katalog (Titel, nodeId, Beschreibung,
Keywords) plus den Registry-Text mit den Verwendungshinweisen der Redaktion. Die Anleitungen selbst
kommen NICHT mit — dafür danach \`get_skill\` mit der nodeId. Der Weg zu Skills führt hier über die Sammlung, die sie freigibt.`,
  'get_skill_registry.title':
    'Skills dieser Sammlung',
} as const satisfies Record<string, string>;
