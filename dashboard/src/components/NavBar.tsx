export type View = 'overview' | 'chat' | 'agents' | 'tasks' | 'memory' | 'system' | 'settings';

const ITEMS: { id: View; label: string }[] = [
  { id: 'overview', label: 'Übersicht' },
  { id: 'chat', label: 'Chat' },
  { id: 'agents', label: 'Agenten' },
  { id: 'tasks', label: 'Aufgaben' },
  { id: 'memory', label: 'Wissen' },
  { id: 'system', label: 'System' },
];

export function NavBar({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  return (
    <nav className="navbar">
      {ITEMS.map((i) => (
        <button key={i.id} className={view === i.id ? 'on' : ''} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
      <i className="sep" />
      <button
        className={`icon ${view === 'settings' ? 'on' : ''}`}
        aria-label="Einstellungen"
        title="Einstellungen"
        onClick={() => onChange('settings')}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
        </svg>
      </button>
    </nav>
  );
}
