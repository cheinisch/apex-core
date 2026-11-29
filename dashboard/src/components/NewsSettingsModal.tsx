import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { NewsFeed } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Wird nach jeder Änderung mit der aktuellen Liste aufgerufen (für die Zusammenfassung in den Einstellungen). */
  onChange: (feeds: NewsFeed[]) => void;
}

/** Nachrichten-Feeds (RSS/Atom) des News-Agenten: hinzufügen, bearbeiten, ein-/ausschalten und löschen. */
export function NewsSettingsModal({ open, onClose, onChange }: Props) {
  const [feeds, setFeeds] = useState<NewsFeed[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');

  const apply = (list: NewsFeed[]) => {
    setFeeds(list);
    onChange(list);
  };

  const reload = () => api.newsFeeds().then(apply);

  useEffect(() => {
    if (!open) return;
    setError('');
    setEditId(null);
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  /** Führt eine Änderung aus, zeigt Fehler des Cores und lädt danach die Liste neu. */
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!url.trim()) return;
    if (await run(() => api.newsFeedAdd(url.trim(), name.trim() || undefined))) {
      setUrl('');
      setName('');
    }
  };

  const startEdit = (f: NewsFeed) => {
    setEditId(f.id);
    setEditName(f.name);
    setEditUrl(f.url);
    setError('');
  };

  const saveEdit = async (f: NewsFeed) => {
    const patch: { name?: string; url?: string } = {};
    if (editName.trim() && editName.trim() !== f.name) patch.name = editName.trim();
    if (editUrl.trim() && editUrl.trim() !== f.url) patch.url = editUrl.trim();
    if (!Object.keys(patch).length) return setEditId(null);
    if (await run(() => api.newsFeedUpdate(f.id, patch))) setEditId(null);
  };

  const remove = (f: NewsFeed) => {
    if (!window.confirm(`Feed „${f.name}“ löschen?`)) return;
    void run(() => api.newsFeedDelete(f.id));
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Nachrichten</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <div className="label">Feeds</div>
          {!feeds ? (
            <div className="status loading"><span className="dot warn" />Lädt …</div>
          ) : feeds.length ? (
            <ul className="info-list feed-list">
              {feeds.map((f) =>
                editId === f.id ? (
                  <li key={f.id}>
                    <div className="feed-edit">
                      <input aria-label="Name" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Name" />
                      <input aria-label="Adresse" value={editUrl} onChange={(e) => setEditUrl(e.target.value)} placeholder="https://…/feed.xml" />
                      <div className="feed-actions">
                        <button type="button" className="btn small" disabled={busy} onClick={() => void saveEdit(f)}>
                          {busy ? 'Prüft …' : 'Speichern'}
                        </button>
                        <button type="button" className="btn small" disabled={busy} onClick={() => setEditId(null)}>Abbrechen</button>
                      </div>
                    </div>
                  </li>
                ) : (
                  <li key={f.id} className={f.active ? '' : 'feed-off'}>
                    <div className="feed-main">
                      <span className="feed-name">{f.name}</span>
                      <span className="feed-url" title={f.url}>{f.url}</span>
                    </div>
                    <div className="feed-actions">
                      <label className="status small">
                        <input
                          type="checkbox"
                          checked={f.active}
                          disabled={busy}
                          onChange={(e) => void run(() => api.newsFeedUpdate(f.id, { active: e.target.checked }))}
                        />{' '}
                        aktiv
                      </label>
                      <button type="button" className="btn small" disabled={busy} onClick={() => startEdit(f)}>Bearbeiten</button>
                      <button type="button" className="btn small danger" disabled={busy} onClick={() => remove(f)}>Löschen</button>
                    </div>
                  </li>
                ),
              )}
            </ul>
          ) : (
            <div className="hint">Noch keine Feeds. Ohne Feed kann der News-Agent keine Meldungen lesen.</div>
          )}
        </div>

        <div className="field">
          <div className="label">Feed hinzufügen</div>
          <div className="field-row">
            <input aria-label="Adresse des Feeds" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/feed.xml" onKeyDown={(e) => e.key === 'Enter' && void add()} />
            <input aria-label="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (optional)" onKeyDown={(e) => e.key === 'Enter' && void add()} />
            <button type="button" className="btn" disabled={busy || !url.trim()} onClick={() => void add()}>
              {busy ? 'Prüft …' : 'Hinzufügen'}
            </button>
          </div>
          <div className="hint">
            RSS- oder Atom-Adresse. Sie wird vor dem Speichern geprüft; ohne Namen gilt der Titel des Feeds. Der News-Agent liest die aktiven Feeds und kann
            einzelne Artikel komplett öffnen. Abgerufen werden nur öffentliche Adressen.
          </div>
        </div>

        {error && (
          <div className="status error">
            <span className="dot err" />
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
