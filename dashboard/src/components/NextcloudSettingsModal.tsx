import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, useSettings } from '../lib/settings';
import type { NextcloudCalendar, NextcloudCalendars, NextcloudStatus } from '../lib/types';

export type NextcloudFeedback = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  status: NextcloudStatus;
  onChanged: () => void;
}

/** Nextcloud verbinden (CalDAV): Adresse, Benutzer und App-Passwort eintragen, Verbindung prüfen. */
export function NextcloudSettingsModal({ open, onClose, status, onChanged }: Props) {
  const [url, setUrl] = useState(status.url);
  const [username, setUsername] = useState(status.username);
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<NextcloudFeedback>({ kind: 'idle' });
  const [lists, setLists] = useState<NextcloudCalendars | null>(null);
  const [listError, setListError] = useState('');
  const hidden = useSettings().agendaHidden ?? [];

  const loadLists = () => {
    setListError('');
    api.nextcloudCalendars().then(setLists, (err: Error) => setListError(err.message));
  };

  useEffect(() => {
    if (open && status.configured) loadLists();
    if (!status.configured) setLists(null);
  }, [open, status.configured]);

  if (!open) return null;

  async function toggle(kind: 'events' | 'tasks', cal: NextcloudCalendar, field: 'read' | 'write', value: boolean) {
    const next = { ...cal, [field]: value };
    // sofort anzeigen, bei Fehler zurücksetzen
    setLists((l) => l && { ...l, [kind]: l[kind].map((c) => (c.id === cal.id ? next : c)) });
    try {
      await api.setNextcloudAccess({ kind, id: cal.id, read: next.read, write: next.write });
    } catch (err) {
      setLists((l) => l && { ...l, [kind]: l[kind].map((c) => (c.id === cal.id ? cal : c)) });
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  function setShown(id: string, shown: boolean) {
    const rest = hidden.filter((x) => x !== id);
    void saveSettings({ agendaHidden: shown ? rest : [...rest, id] });
  }

  function renderList(title: string, kind: 'events' | 'tasks', items: NextcloudCalendar[]) {
    return (
      <div className="nc-lists">
        <div className="label">{title}</div>
        <div className="nc-list">
          {items.length === 0 && <div className="nc-empty">Keine gefunden</div>}
          {items.map((c) => (
            <div className="nc-row" key={c.id}>
              <span className="nc-name" title={c.id}>{c.name}</span>
              <label className={`nc-check ${c.read ? 'on' : ''}`}>
                <input type="checkbox" checked={c.read} onChange={(e) => void toggle(kind, c, 'read', e.target.checked)} />
                Lesen
              </label>
              <label className={`nc-check ${c.write ? 'on' : ''}`}>
                <input type="checkbox" checked={c.write} onChange={(e) => void toggle(kind, c, 'write', e.target.checked)} />
                Schreiben
              </label>
              {kind === 'tasks' && (
                <label className={`nc-check ${!hidden.includes(c.id) ? 'on' : ''}`} title="In der Agenda der Übersicht anzeigen">
                  <input type="checkbox" checked={!hidden.includes(c.id)} disabled={!c.read} onChange={(e) => setShown(c.id, e.target.checked)} />
                  In Agenda
                </label>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setFeedback({ kind: 'loading', text: 'Prüfe Zugangsdaten …' });
    try {
      const r = await api.connectNextcloud({ url: url.trim(), username: username.trim(), password });
      setPassword('');
      setFeedback({ kind: 'ok', text: `Verbunden · ${r.calendars.length} Kalender gefunden` });
      onChanged();
      loadLists();
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  async function test() {
    setFeedback({ kind: 'loading', text: 'Teste …' });
    try {
      const r = await api.testNextcloud();
      setFeedback({ kind: 'ok', text: `Verbindung funktioniert · ${r.calendars.length} Kalender` });
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    }
  }

  async function disconnect() {
    await api.disconnectNextcloud();
    setFeedback({ kind: 'idle' });
    setPassword('');
    setLists(null);
    onChanged();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Nextcloud</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="nc-url">Adresse</label>
          <input id="nc-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://cloud.example.de" />
          <label className="label" htmlFor="nc-user">Benutzername</label>
          <input id="nc-user" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" />
          <label className="label" htmlFor="nc-pass">App-Passwort</label>
          <input
            id="nc-pass"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={status.configured ? 'gespeichert – zum Ersetzen neu eingeben' : ''}
          />
          <div className="hint">
            Das App-Passwort erstellst du in Nextcloud unter Einstellungen → Sicherheit. Es wird im Core gespeichert und
            nicht an den Browser ausgegeben. Apex darf nur Kalender und Aufgabenlisten verwenden, die du unten ausdrücklich freigibst.
          </div>
          <div className="field-row">
            <button type="submit" className="btn" disabled={!url.trim() || !username.trim() || !password.trim() || feedback.kind === 'loading'}>
              Verbinden
            </button>
          </div>
        </form>

        {feedback.text && (
          <div className={`status ${feedback.kind}`}>
            <span className={`dot ${feedback.kind === 'ok' ? 'ok' : feedback.kind === 'error' ? 'err' : 'warn'}`} />
            {feedback.text}
          </div>
        )}

        {status.configured && (
          <>
            {listError && <div className="status error">{listError}</div>}
            {lists && renderList('Kalender', 'events', lists.events)}
            {lists && renderList('Aufgabenlisten', 'tasks', lists.tasks)}
            {lists && <div className="hint">Lesen: Apex darf Einträge abrufen. Schreiben: Apex darf neue Einträge anlegen bzw. Aufgaben erledigen. Neue Einträge landen in der ersten Liste mit Schreibfreigabe. „In Agenda“: ob die Aufgaben der Liste in der Agenda der Übersicht erscheinen (Apex selbst darf sie trotzdem lesen).</div>}
          </>
        )}

        {status.configured && (
          <div className="field">
            <div className="hint">Verbunden als {status.username} · {status.url}</div>
            <div className="field-row">
              <button type="button" className="btn" onClick={test}>Verbindung testen</button>
              <button type="button" className="btn" onClick={disconnect}>Trennen</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
