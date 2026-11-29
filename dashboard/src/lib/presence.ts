import { useEffect } from 'react';
import { api } from './api';
import { activeConversationId, onConversationChange } from './useChat';

/*
 * Anwesenheit: Solange das Dashboard offen ist, meldet es dem Core regelmäßig, welches Gespräch gerade sichtbar ist.
 * Der Core meldet fertige Chat-Antworten nur dort, wo sie niemand sieht (siehe core/src/chatNotify.ts).
 * „Sichtbar“ heißt: Tab im Vordergrund und Übersicht oder Chat offen.
 */
const CLIENT_ID = crypto.randomUUID();
const EVERY_MS = 20_000;
const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';

export function usePresence(active: boolean, view: string) {
  useEffect(() => {
    if (!active) return;
    const watching = view === 'dashboard' || view === 'chat';
    const send = () => {
      const visible = document.visibilityState === 'visible' && watching;
      void api.presence(CLIENT_ID, visible ? activeConversationId() : null).catch(() => undefined);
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
  }, [active, view]);
}
