import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { McpServer, McpTool } from '../lib/types';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Wird nach jeder Änderung mit der aktuellen Liste aufgerufen (für die Zusammenfassung in den Einstellungen). */
  onChange: (servers: McpServer[]) => void;
}

type Check = { busy: true } | { busy: false; tools: McpTool[] } | { busy: false; error: string };

const EMPTY = { name: '', url: '', token: '', allowWrite: false };

/** Fremde MCP-Server: hinzufügen, bearbeiten, prüfen und entfernen. Ihre Werkzeuge stehen im Chat zur Verfügung. */
export function McpSettingsModal({ open, onClose, onChange }: Props) {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [form, setForm] = useState(EMPTY);
  /** Name des Servers, der gerade bearbeitet wird; sonst legt das Formular einen neuen an. */
  const [editing, setEditing] = useState<string | null>(null);
  const [removeToken, setRemoveToken] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (name: string) => {
    setChecks((c) => ({ ...c, [name]: { busy: true } }));
    let result: Check;
    try {
      result = { busy: false, tools: (await api.mcpServerTest(name)).tools };
    } catch (e) {
      result = { busy: false, error: (e as Error).message };
    }
    setChecks((c) => ({ ...c, [name]: result }));
  };

  const reload = async () => {
    const list = await api.mcpServers();
    setServers(list);
    onChange(list);
    return list;
  };

  const reset = () => {
    setForm(EMPTY);
    setEditing(null);
    setRemoveToken(false);
  };

  useEffect(() => {
    if (!open) return;
    setError('');
    reset();
    void reload().then((list) => list.forEach((s) => void check(s.name)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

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

  const edited = servers?.find((s) => s.name === editing);
  const ready = !!form.name.trim() && !!form.url.trim();

  const submit = async () => {
    if (!ready || busy) return;
    const name = form.name.trim();
    const url = form.url.trim();
    const token = form.token.trim();
    const saved = await run(() =>
      editing
        ? api.mcpServerUpdate(editing, { url, allowWrite: form.allowWrite, ...(removeToken ? { token: '' } : token ? { token } : {}) })
        : api.mcpServerAdd({ name, url, allowWrite: form.allowWrite, ...(token ? { token } : {}) }),
    );
    if (saved) {
      reset();
      void check(name);
    }
  };

  const startEdit = (s: McpServer) => {
    setEditing(s.name);
    setForm({ name: s.name, url: s.url, token: '', allowWrite: s.allowWrite });
    setRemoveToken(false);
    setError('');
  };

  const remove = async (s: McpServer) => {
    if (!window.confirm(`MCP-Server „${s.name}“ entfernen?`)) return;
    if ((await run(() => api.mcpServerDelete(s.name))) && editing === s.name) reset();
  };

  const enter = (e: React.KeyboardEvent) => e.key === 'Enter' && void submit();

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>MCP-Server</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <div className="label">Verbundene Server</div>
          {!servers ? (
            <div className="status loading"><span className="dot warn" />Lädt …</div>
          ) : servers.length ? (
            <ul className="info-list feed-list">
              {servers.map((s) => {
                const c = checks[s.name];
                const tools = c && !c.busy && 'tools' in c ? c.tools : null;
                const failed = c && !c.busy && 'error' in c ? c.error : '';
                return (
                  <li key={s.name}>
                    <div className="feed-main">
                      <span className="feed-name">{s.name}</span>
                      <span className="feed-url" title={s.url}>{s.url}</span>
                      <div className={`status small ${failed ? 'error' : tools ? 'ok' : ''}`}>
                        <span className={`dot ${failed ? 'err' : tools ? 'ok' : 'warn'}`} />
                        {failed || (tools ? `${tools.filter((t) => t.offered).length} von ${tools.length} Werkzeugen im Chat` : 'Prüft …')}
                        {s.allowWrite ? ' · Schreiben erlaubt' : ''}
                      </div>
                      {!!tools?.length && (
                        <details className="mcp-tools">
                          <summary>Werkzeuge</summary>
                          <ul>
                            {tools.map((t) => (
                              <li key={t.name} className={t.offered ? '' : 'off'}>
                                <b>{t.name}</b>{t.offered ? '' : ' (gesperrt, nicht nur lesend)'}
                                {t.description && <span>{t.description}</span>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                    <div className="feed-actions">
                      <button type="button" className="btn small" disabled={c?.busy} onClick={() => void check(s.name)}>Prüfen</button>
                      <button type="button" className="btn small" disabled={busy} onClick={() => startEdit(s)}>Bearbeiten</button>
                      <button type="button" className="btn small danger" disabled={busy} onClick={() => void remove(s)}>Löschen</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="hint">Noch keine MCP-Server verbunden.</div>
          )}
        </div>

        <div className="field">
          <div className="label">{editing ? `„${editing}“ bearbeiten` : 'Server hinzufügen'}</div>
          {!editing && (
            <div className="field-row">
              <input aria-label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name, z. B. waze" onKeyDown={enter} />
            </div>
          )}
          <div className="field-row">
            <input aria-label="Adresse" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="http://…/mcp" onKeyDown={enter} />
          </div>
          <div className="field-row">
            <input
              type="password"
              autoComplete="new-password"
              aria-label="Bearer-Token"
              value={form.token}
              disabled={removeToken}
              onChange={(e) => setForm({ ...form, token: e.target.value })}
              placeholder={edited?.hasToken ? 'Token gespeichert – leer lassen, um ihn zu behalten' : 'Bearer-Token (optional)'}
              onKeyDown={enter}
            />
          </div>
          {edited?.hasToken && (
            <label className="status small">
              <input type="checkbox" checked={removeToken} onChange={(e) => setRemoveToken(e.target.checked)} /> gespeicherten Token entfernen
            </label>
          )}
          <label className="status small">
            <input type="checkbox" checked={form.allowWrite} onChange={(e) => setForm({ ...form, allowWrite: e.target.checked })} />{' '}
            auch schreibende Werkzeuge erlauben
          </label>
          <div className="field-row">
            <button type="button" className="btn" disabled={busy || !ready} onClick={() => void submit()}>
              {editing ? 'Speichern' : 'Hinzufügen'}
            </button>
            {editing && <button type="button" className="btn" disabled={busy} onClick={reset}>Abbrechen</button>}
          </div>
          <div className="hint">
            Name aus a–z, 0–9 und Bindestrich. Ohne Schreibfreigabe nutzt der Chat nur Werkzeuge, die der Server als rein lesend kennzeichnet.
            Der Token wird verschlüsselt gespeichert und nicht wieder angezeigt.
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
