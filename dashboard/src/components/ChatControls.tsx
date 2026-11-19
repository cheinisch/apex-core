import { saveSettings, type Settings } from '../lib/settings';
import type { Effort } from '../lib/ollama';

const EFFORTS: { id: Effort; label: string }[] = [
  { id: 'low', label: 'Niedrig' },
  { id: 'medium', label: 'Mittel' },
  { id: 'high', label: 'Hoch' },
];

/** Modellwahl (nur in den Einstellungen als verfügbar markierte Modelle), Denken an/aus und Aufwand. */
export function ChatControls({ settings, onOpenSettings }: { settings: Settings; onOpenSettings: () => void }) {
  if (settings.availableModels.length === 0) {
    return (
      <button className="model-line" onClick={onOpenSettings}>
        <span className="dot warn" />
        <span className="label">Modell</span>
        <span>kein Modell als verfügbar markiert</span>
      </button>
    );
  }

  return (
    <div className="chat-controls">
      <select
        className="model-select"
        value={settings.availableModels.includes(settings.model) ? settings.model : ''}
        onChange={(e) => saveSettings({ model: e.target.value })}
      >
        {!settings.availableModels.includes(settings.model) && <option value="">Modell wählen …</option>}
        {settings.availableModels.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
      <button
        type="button"
        className={`think-toggle ${settings.thinking ? 'on' : ''}`}
        onClick={() => saveSettings({ thinking: !settings.thinking })}
        title="Denken ein-/ausschalten"
      >
        Denken {settings.thinking ? 'an' : 'aus'}
      </button>
      {settings.thinking && (
        <div className="effort-group">
          {EFFORTS.map((e) => (
            <button
              key={e.id}
              type="button"
              className={settings.effort === e.id ? 'on' : ''}
              onClick={() => saveSettings({ effort: e.id })}
            >
              {e.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
