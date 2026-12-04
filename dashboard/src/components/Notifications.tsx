import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { usePoll } from '../lib/usePoll';

/** Öffnet das Gespräch zur Meldung; App und Chat reagieren auf `popstate`. */
function openChat(conversationId: string) {
  history.pushState(null, '', `/chat/${conversationId}`);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** Glocke in der Navigation: ungelesene Meldungen der Kommunikation (Kanal „web“), aufklappbar. */
export function Notifications() {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  // `tick` steht absichtlich in den Abhängigkeiten: Nach „gelesen“ lädt die Liste sofort neu.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => api.notifications(), [tick]);
  const data = usePoll(load, 30000);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  // Neue Meldung, während der Tab nicht im Vordergrund ist: zusätzlich als Hinweis des Browsers (wenn erlaubt).
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    if (seen.current && 'Notification' in window && Notification.permission === 'granted' && document.visibilityState === 'hidden') {
      for (const n of data.items) {
        if (n.read || seen.current.has(n.id)) continue;
        const hint = new Notification(n.title, { body: n.text, tag: n.id });
        hint.onclick = () => {
          window.focus();
          hint.close();
          void api.notificationRead(n.id);
          if (n.conversationId) openChat(n.conversationId);
        };
      }
    }
    seen.current = new Set(data.items.map((n) => n.id));
  }, [data]);
  const canAsk = 'Notification' in window && Notification.permission === 'default';
  const allow = () => void Notification.requestPermission().then(() => setTick((t) => t + 1));

  // Berechtigung beim ersten Klick oder Tastendruck anfragen (Browser verlangen dafür eine Nutzeraktion).
  useEffect(() => {
    if (!('Notification' in window) || Notification.permission !== 'default') return;
    const ask = () => {
      removeEventListener('pointerdown', ask);
      removeEventListener('keydown', ask);
      void Notification.requestPermission().then(() => setTick((t) => t + 1));
    };
    addEventListener('pointerdown', ask);
    addEventListener('keydown', ask);
    return () => {
      removeEventListener('pointerdown', ask);
      removeEventListener('keydown', ask);
    };
  }, []);

  const items = data?.items ?? [];
  const unread = data?.unread ?? 0;

  const read = (id: string) => void api.notificationRead(id).then(() => setTick((t) => t + 1));
  const readAll = () => void api.notificationsReadAll().then(() => setTick((t) => t + 1));

  return (
    <div className="notif" ref={box}>
      <button
        type="button"
        className="icon"
        aria-label={unread ? `${unread} ungelesene Meldungen` : 'Meldungen'}
        title="Meldungen"
        onClick={() => setOpen((o) => !o)}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16zM10 21h4" />
        </svg>
        {unread > 0 && <span className="notif-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-pop" role="dialog" aria-label="Meldungen">
          <div className="notif-head">
            <span>Meldungen</span>
            {unread > 0 && (
              <button type="button" className="notif-all" onClick={readAll}>
                Alle gelesen
              </button>
            )}
          </div>
          {canAsk && (
            <button type="button" className="notif-all" onClick={allow}>
              Hinweise des Browsers erlauben
            </button>
          )}
          {items.length === 0 ? (
            <div className="notif-empty muted">Keine Meldungen</div>
          ) : (
            <ul>
              {items.map((n) => (
                <li key={n.id} className={`${n.read ? '' : 'unread'} ${n.priority === 'high' ? 'high' : ''}`}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!n.read) read(n.id);
                      if (n.conversationId) {
                        setOpen(false);
                        openChat(n.conversationId);
                      }
                    }}
                  >
                    <b>{n.title}</b>
                    <span className="notif-text">{n.text}</span>
                    <time className="muted mono">{new Date(n.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
