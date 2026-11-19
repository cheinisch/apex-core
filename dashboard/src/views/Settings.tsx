import { useCallback, useEffect, useState } from 'react';
import { formatSize, listModels, version, type OllamaModel } from '../lib/ollama';
import { saveSettings, useSettings } from '../lib/settings';

type Status = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

export function Settings() {
  const s = useSettings();
  const [url, setUrl] = useState(s.ollamaUrl);
  const [prompt, setPrompt] = useState(s.systemPrompt);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const load = useCallback(async (target: string) => {
    setStatus({ kind: 'loading', text: 'Verbinde …' });
    try {
      const [list, v] = await Promise.all([listModels(target), version(target)]);
      setModels(list);
      setStatus({
        kind: 'ok',
        text: `Verbunden${v ? ` · Ollama ${v}` : ''} · ${list.length} ${list.length === 1 ? 'Modell' : 'Modelle'}`,
      });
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
        <form className="field" onSubmit={connect}>
          <label className="label" htmlFor="ollama-url">Ollama-Adresse</label>
          <div className="field-row">
            <input id="ollama-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://192.168.1.10:11434" />
            <button type="submit" className="btn">{status.kind === 'loading' ? 'Lädt …' : 'Verbinden'}</button>
          </div>
          <div className="hint">
            Der Browser spricht Ollama direkt an. Dafür muss Ollama Anfragen von dieser Seite erlauben – auf dem
            Ollama-Host <code>OLLAMA_ORIGINS=*</code> setzen (oder genauer die Adresse des Dashboards eintragen) und
            Ollama neu starten.
          </div>
          {status.text && <div className={`status ${status.kind}`}><span className={`dot ${status.kind === 'ok' ? 'ok' : status.kind === 'error' ? 'err' : 'warn'}`} />{status.text}</div>}
        </form>

        {models.length > 0 && (
          <div className="field">
            <div className="label">Gefundene Modelle</div>
            <div className="hint">„Verfügbar" markierte Modelle erscheinen als Auswahl im Chat.</div>
            <div className="models">
              {models.map((m) => {
                const available = s.availableModels.includes(m.name);
                return (
                  <div key={m.name} className={`model-row ${s.model === m.name ? 'on' : ''}`}>
                    <button
                      type="button"
                      className={`checkbox ${available ? 'on' : ''}`}
                      aria-label={available ? 'Als verfügbar markiert' : 'Als verfügbar markieren'}
                      title="Im Chat-Dropdown anzeigen"
                      onClick={() => toggleAvailable(m.name)}
                    />
                    <button type="button" className="grow row-main" onClick={() => saveSettings({ model: m.name })} title="Als aktuelles Modell wählen">
                      <span className={`radio ${s.model === m.name ? 'on' : ''}`} />
                      <span className="grow">{m.name}</span>
                      <span className="mono muted">{[m.details?.parameter_size, m.details?.quantization_level].filter(Boolean).join(' · ')}</span>
                      <span className="mono muted">{formatSize(m.size)}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="field">
          <label className="label" htmlFor="sys-prompt">System-Prompt</label>
          <textarea id="sys-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={() => saveSettings({ systemPrompt: prompt })} />
          <div className="hint">Wird jedem Gespräch vorangestellt. Gespeichert beim Verlassen des Feldes.</div>
        </div>
      </section>
    </div>
  );
}
