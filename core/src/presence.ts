/*
 * Anwesenheit der Web-Oberfläche: Das Dashboard meldet regelmäßig (`POST /presence`), ob ein Browser offen ist
 * und welches Gespräch dort gerade sichtbar ist. Der Core nutzt das, um Chat-Antworten nur dort zu melden, wo
 * sie niemand sieht (`chatNotify.ts`). Nur im Speicher; nach einem Neustart meldet sich das Dashboard von selbst neu.
 */

/** So lange gilt eine Meldung als frisch (Hintergrund-Tabs drosseln Zeitgeber auf etwa eine Minute). */
const FRESH_MS = 90_000;

interface Client {
  seen: number;
  /** Gespräch, das in diesem Browser sichtbar ist (Tab im Vordergrund, Chat oder Übersicht offen); sonst `null`. */
  conversationId: string | null;
}

const clients = new Map<string, Client>();

function prune(now = Date.now()): void {
  for (const [id, c] of clients) if (now - c.seen > FRESH_MS) clients.delete(id);
}

export function reportPresence(clientId: string, conversationId: string | null): void {
  clients.set(clientId, { seen: Date.now(), conversationId });
  prune();
}

/** Browser hat sich verabschiedet (Tab geschlossen). */
export function dropPresence(clientId: string): void {
  clients.delete(clientId);
}

/** Ist irgendwo ein Dashboard offen? */
export function webOpen(): boolean {
  prune();
  return clients.size > 0;
}

/** Schaut gerade jemand im Dashboard auf dieses Gespräch? */
export function webViewing(conversationId: string): boolean {
  prune();
  for (const c of clients.values()) if (c.conversationId === conversationId) return true;
  return false;
}
