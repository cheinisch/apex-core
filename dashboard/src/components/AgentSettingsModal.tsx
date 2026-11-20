interface Props {
  open: boolean;
  onClose: () => void;
  name: string;
  /** Gespeicherte Auswahl; leer = Chat-Modell. */
  selected: string;
  chatModel: string;
  availableModels: string[];
  onSelect: (model: string) => void;
}

/** Modell eines Hintergrund-Agenten wählen; ohne Auswahl folgt der Agent dem Chat-Modell. */
export function AgentSettingsModal({ open, onClose, name, selected, chatModel, availableModels, onSelect }: Props) {
  if (!open) return null;

  const options = [...new Set([...availableModels, ...(selected ? [selected] : [])])];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{name}: Modell</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>

        <div className="field">
          <div className="hint">
            Wähle das Modell, mit dem dieser Agent arbeitet. „Chat-Modell" folgt dem Modell im Chat.
            Verfügbare Modelle markierst du in den Ollama-Einstellungen.
          </div>
          <div className="models">
            <div className={`model-row ${selected === '' ? 'on' : ''}`}>
              <button type="button" className="grow row-main" onClick={() => onSelect('')}>
                <span className={`radio ${selected === '' ? 'on' : ''}`} />
                <span className="grow">Chat-Modell{chatModel ? ` (${chatModel})` : ''}</span>
              </button>
            </div>
            {options.map((m) => (
              <div key={m} className={`model-row ${selected === m ? 'on' : ''}`}>
                <button type="button" className="grow row-main" onClick={() => onSelect(m)}>
                  <span className={`radio ${selected === m ? 'on' : ''}`} />
                  <span className="grow">{m}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
