import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { OllamaModel } from '../lib/ollama';
import { OllamaSettingsModal, type OllamaStatus } from '../components/OllamaSettingsModal';
import { LocationSettingsModal } from '../components/LocationSettingsModal';
import { saveSettings, useSettings, useSettingsHydrated } from '../lib/settings';

export function Settings() {
  const s = useSettings();
  const hydrated = useSettingsHydrated();
  const [url, setUrl] = useState(s.ollamaUrl);
  const [prompt, setPrompt] = useState(s.systemPrompt);
  const [vaneHost, setVaneHost] = useState(s.vaneHost);
  const [vanePort, setVanePort] = useState(s.vanePort);
  const [vaneError, setVaneError] = useState('');

  // Einstellungen kommen jetzt aus dem Core (SQLite) und sind beim ersten Rendern hier noch nicht
  // da (siehe lib/settings.ts#hydrate) – sobald sie eintreffen, die Eingabefelder einmal nachziehen.
  useEffect(() => {
    if (!hydrated) return;
    setUrl(s.ollamaUrl);
    setPrompt(s.systemPrompt);
    setVaneHost(s.vaneHost);
    setVanePort(s.vanePort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<OllamaStatus>({ kind: 'idle' });
  const [modalOpen, setModalOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);

  // Der Core fragt Ollama ab (Adresse kommt aus den gespeicherten Einstellungen).
  const load = useCallback(async () => {
    setStatus({ kind: 'loading', text: 'Verbinde …' });
    try {
      const { version, models: list } = await api.ollamaModels();
      setModels(list);
      setStatus({
        kind: 'ok',
        text: `Verbunden${version ? ` · Ollama ${version}` : ''} · ${list.length} ${list.length === 1 ? 'Modell' : 'Modelle'}`,
      });
    } catch (e) {
      setModels([]);
      setStatus({ kind: 'error', text: (e as Error).message });
    }
  }, []);

  // Beim Öffnen der Seite, sobald die gespeicherten Einstellungen da sind.
  useEffect(() => {
    if (hydrated && s.ollamaUrl) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    const v = url.trim().replace(/\/+$/, '');
    if (!v) return;
    // Erst speichern, dann laden: der Core liest die Adresse aus den Einstellungen.
    await saveSettings({ ollamaUrl: v });
    await load();
  }

  async function saveVane(e: React.FormEvent) {
    e.preventDefault();
    const host = vaneHost.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const port = vanePort.trim();
    if (port && !/^\d{1,5}$/.test(port)) {
      setVaneError('Der Port muss eine Zahl zwischen 1 und 65535 sein.');
      return;
    }
    if (port && (Number(port) < 1 || Number(port) > 65535)) {
      setVaneError('Der Port muss eine Zahl zwischen 1 und 65535 sein.');
      return;
    }
    setVaneError('');
    await saveSettings({ vaneHost: host, vanePort: port });
    setVaneHost(host);
  }

  function toggleAvailable(name: string) {
    const next = s.availableModels.includes(name)
      ? s.availableModels.filter((m) => m !== name)
      : [...s.availableModels, name];
    saveSettings({ availableModels: next });
  }

  return (
    <div className="page">
      <header className="page-head">
        <div className="label">Einstellungen</div>
        <h1>Modelle</h1>
      </header>

      <section className="narrow">
        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Ollama</div>
            {status.text && <div className={`status small ${status.kind}`}><span className={`dot ${status.kind === 'ok' ? 'ok' : status.kind === 'error' ? 'err' : 'warn'}`} />{status.text}</div>}
          </div>
          <button type="button" className="btn" onClick={() => setModalOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Standort</div>
            <div className="status small">
              {s.homeName ? `${s.homeName} · ${s.homeLat?.toFixed(2)}, ${s.homeLon?.toFixed(2)}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setLocationOpen(true)}>Einstellungen</button>
        </div>

        <form className="field" onSubmit={saveVane}>
          <label className="label" htmlFor="vane-host">Websuche (Vane)</label>
          <div className="field-row">
            <input id="vane-host" value={vaneHost} onChange={(e) => setVaneHost(e.target.value)} placeholder="172.16.2.32" />
            <input id="vane-port" value={vanePort} onChange={(e) => setVanePort(e.target.value)} placeholder="3000" inputMode="numeric" style={{ flex: '0 0 110px' }} />
            <button type="submit" className="btn">Speichern</button>
          </div>
          <div className="hint">
            {vaneError ? <span className="err">{vaneError}</span> : 'IP-Adresse und Port der Vane-Instanz. Leer lassen, um die Vorgabe des Tools-Dienstes zu nutzen.'}
          </div>
        </form>

        <div className="field">
          <label className="label" htmlFor="sys-prompt">System-Prompt</label>
          <textarea id="sys-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={() => saveSettings({ systemPrompt: prompt })} />
          <div className="hint">Wird jedem Gespräch vorangestellt. Gespeichert beim Verlassen des Feldes.</div>
        </div>
      </section>

      <OllamaSettingsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        url={url}
        onUrlChange={setUrl}
        onConnect={connect}
        status={status}
        models={models}
        currentModel={s.model}
        availableModels={s.availableModels}
        onSelectModel={(name) => saveSettings({ model: name })}
        onToggleAvailable={toggleAvailable}
      />
      <LocationSettingsModal open={locationOpen} onClose={() => setLocationOpen(false)} />
    </div>
  );
}
