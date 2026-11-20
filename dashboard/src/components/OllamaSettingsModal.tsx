import { formatSize, type OllamaModel } from '../lib/ollama';

/** Nur Fähigkeiten, die im Chat tatsächlich etwas bedeuten; "completion"/"insert"/"embedding" sind Basis bzw. hier irrelevant. */
const CAPABILITY_LABELS: Record<string, string> = {
  tools: 'Werkzeuge',
  vision: 'Bilder',
  thinking: 'Denken',
};

export type OllamaStatus = { kind: 'idle' | 'loading' | 'ok' | 'error'; text?: string };

interface Props {
  open: boolean;
  onClose: () => void;
  url: string;
  onUrlChange: (v: string) => void;
  onConnect: (e: React.FormEvent) => void;
  status: OllamaStatus;
  models: OllamaModel[];
  currentModel: string;
  availableModels: string[];
  onSelectModel: (name: string) => void;
  onToggleAvailable: (name: string) => void;
}

/** Verbindung zu Ollama herstellen, gefundene Modelle als verfügbar markieren und das aktuelle Modell wählen. */
export function OllamaSettingsModal({
  open, onClose, url, onUrlChange, onConnect, status, models, currentModel, availableModels, onSelectModel, onToggleAvailable,
}: Props) {
  if (!open) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Ollama-Einstellungen</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <form className="field" onSubmit={onConnect}>
          <label className="label" htmlFor="ollama-url">Ollama-Adresse</label>
          <div className="field-row">
            <input id="ollama-url" value={url} onChange={(e) => onUrlChange(e.target.value)} placeholder="http://192.168.1.10:11434" />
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
                const available = availableModels.includes(m.name);
                return (
                  <div key={m.name} className={`model-row ${currentModel === m.name ? 'on' : ''}`}>
                    <button
                      type="button"
                      className={`checkbox ${available ? 'on' : ''}`}
                      aria-label={available ? 'Als verfügbar markiert' : 'Als verfügbar markieren'}
                      title="Im Chat-Dropdown anzeigen"
                      onClick={() => onToggleAvailable(m.name)}
                    />
                    <button type="button" className="grow row-main" onClick={() => onSelectModel(m.name)} title="Als aktuelles Modell wählen">
                      <span className={`radio ${currentModel === m.name ? 'on' : ''}`} />
                      <span className="grow">{m.name}</span>
                      <span className="mono muted">{[m.details?.parameter_size, m.details?.quantization_level].filter(Boolean).join(' · ')}</span>
                      <span className="mono muted">{formatSize(m.size)}</span>
                      {(m.capabilities ?? [])
                        .filter((c) => CAPABILITY_LABELS[c])
                        .map((c) => (
                          <span key={c} className="pill">{CAPABILITY_LABELS[c]}</span>
                        ))}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
