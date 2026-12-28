import { newId } from './id';
import { useEffect } from 'react';
import { api } from './api';
import { activeConversationId, onConversationChange } from './useChat';

/*
 * Anwesenheit: Solange das Dashboard offen ist, meldet es dem Core regelmäßig, welches Gespräch gerade sichtbar ist.
 * Der Core meldet fertige Chat-Antworten nur dort, wo sie niemand sieht (siehe core/src/chat_notify.rs).
 * „Offen“ heißt: Das Gespräch ist im Dashboard geöffnet – egal, ob der Tab im Vordergrund ist oder eine andere Seite
 * gezeigt wird. Für ein offenes Gespräch gibt es keine Meldung.
 */
const CLIENT_ID = newId();
const EVERY_MS = 20_000;
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

export function usePresence(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const send = () => {
      void api.presence(CLIENT_ID, activeConversationId()).catch(() => undefined);
    };
    send();
    const timer = setInterval(send, EVERY_MS);
    const offConv = onConversationChange(send);
    document.addEventListener('visibilitychange', send);
    // Tab schließen: Browser abmelden, damit der Core nicht 90 Sekunden lang einen offenen Browser annimmt.
    const bye = () => navigator.sendBeacon(`${BASE}/presence`, new Blob([JSON.stringify({ clientId: CLIENT_ID, gone: true })], { type: 'application/json' }));
    addEventListener('pagehide', bye);
    return () => {
      clearInterval(timer);
      offConv();
      document.removeEventListener('visibilitychange', send);
      removeEventListener('pagehide', bye);
    };
  }, [active]);
}
