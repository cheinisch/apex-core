/**
 * Hält das gewählte Modell im Speicher: prüft im Hintergrund regelmäßig, ob es in Ollama geladen ist,
 * und lädt es nach, wenn nicht. Läuft im Core – unabhängig davon, ob eine Oberfläche offen ist.
 */
import { activePhase } from './routes/chat.js';
import { ollamaUrl, preload, running, settingsAvailable, settingsModel } from './ollama.js';

let loading = false;
export const isLoading = () => loading;

export async function ensureLoaded(): Promise<void> {
  const base = ollamaUrl();
  const model = settingsModel();
  if (!base || !model || !settingsAvailable().includes(model)) return;
  if (loading || activePhase() !== 'idle') return; // läuft gerade etwas – dann ist das Modell ohnehin geladen
  const r = await running(base);
  if (!r.reachable || r.names.includes(model)) return;
  loading = true;
  try {
    await preload(base, model);
  } catch {
    /* Ollama nicht erreichbar oder Fehler – beim nächsten Durchlauf erneut versuchen */
  } finally {
    loading = false;
  }
}

export function startWatch(): void {
  setTimeout(() => void ensureLoaded(), 3000);
  setInterval(() => void ensureLoaded(), 60000);
}
