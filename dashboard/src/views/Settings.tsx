import { useCallback, useEffect, useState } from 'react';
import { listModels, showModel, version, type OllamaModel } from '../lib/ollama';
import { OllamaSettingsModal, type OllamaStatus } from '../components/OllamaSettingsModal';
import { LocationSettingsModal } from '../components/LocationSettingsModal';
import { saveSettings, useSettings, useSettingsHydrated } from '../lib/settings';

export function Settings() {
  const s = useSettings();
  const hydrated = useSettingsHydrated();
  const [url, setUrl] = useState(s.ollamaUrl);
  const [prompt, setPrompt] = useState(s.systemPrompt);

  // Einstellungen kommen jetzt aus dem Core (SQLite) und sind beim ersten Rendern hier noch nicht
  // da (siehe lib/settings.ts#hydrate) – sobald sie eintreffen, die Eingabefelder einmal nachziehen.
  useEffect(() => {
    if (!hydrated) return;
    setUrl(s.ollamaUrl);
    setPrompt(s.systemPrompt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<OllamaStatus>({ kind: 'idle' });
  const [modalOpen, setModalOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);

  const load = useCallback(async (target: string) => {
    setStatus({ kind: 'loading', text: 'Verbinde …' });
    try {
      const [list, v] = await Promise.all([listModels(target), version(target)]);
      setModels(list);
      setStatus({
        kind: 'ok',
        text: `Verbunden${v ? ` · Ollama ${v}` : ''} · ${list.length} ${list.length === 1 ? 'Modell' : 'Modelle'}`,
      });
      // Fähigkeiten (Werkzeuge/Bilder/Denken) pro Modell nachladen – separat, damit die Liste
      // sofort steht und nicht auf die (je Modell) langsamere /api/show-Antwort wartet.
      const caps = await Promise.all(list.map((m) => showModel(target, m.name)));
      setModels(list.map((m, i) => ({ ...m, capabilities: caps[i] })));
    } catch (e) {
      setModels([]);
      setStatus({ kind: 'error', text: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    if (s.ollamaUrl) load(s.ollamaUrl);
    // nur beim Öffnen der Seite
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function connect(e: React.FormEvent) {
    e.preventDefault();
    const v = url.trim().replace(/\/+$/, '');
    if (!v) return;
    saveSettings({ ollamaUrl: v });
    load(v);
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
