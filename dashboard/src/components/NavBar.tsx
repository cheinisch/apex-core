import { api } from '../lib/api';
import { Notifications } from './Notifications';

export type View = 'dashboard' | 'chat' | 'agents' | 'tasks' | 'mail' | 'memory' | 'system' | 'profile' | 'settings';

const ITEMS: { id: View; label: string }[] = [
  { id: 'dashboard', label: 'Übersicht' },
  { id: 'chat', label: 'Chat' },
  { id: 'agents', label: 'Agenten' },
  { id: 'tasks', label: 'Aufgaben' },
  { id: 'memory', label: 'Wissen' },
  { id: 'system', label: 'System' },
];

/** Normaler Linksklick (ohne Modifier) wird clientseitig geroutet; alles andere (Strg/Cmd-Klick, Mittelklick, Rechtsklick "Link kopieren" …) bleibt ein echter Link. */
function navClick(onChange: (v: View) => void, v: View) {
  return (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onChange(v);
  };
}

export function NavBar({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <nav className="navbar">
      {ITEMS.map((i) => (
        <a key={i.id} href={`/${i.id}`} className={view === i.id ? 'on' : ''} onClick={navClick(onChange, i.id)}>
          {i.label}
        </a>
      ))}
      <i className="sep" />
      <Notifications />
      <a
        href="/profile"
        className={`icon ${view === 'profile' ? 'on' : ''}`}
        aria-label="Profil"
        title="Profil"
        onClick={navClick(onChange, 'profile')}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
        </svg>
      </a>
      <a
        href="/settings"
        className={`icon ${view === 'settings' ? 'on' : ''}`}
        aria-label="Einstellungen"
        title="Einstellungen"
        onClick={navClick(onChange, 'settings')}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
        </svg>
      </a>
      <button
        type="button"
        className="icon"
        aria-label="Abmelden"
        title="Abmelden"
        onClick={() => void api.authLogout().then(() => location.reload())}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M9 4H5v16h4M15 8l4 4-4 4M19 12H9" />
        </svg>
      </button>
    </nav>
  );
}
