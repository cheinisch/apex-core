import { answerLocationPrompt, useLocationPrompt } from '../lib/locationShare';
import { assistantName, useSettings } from '../lib/settings';

/** Frage vor einer Routenfrage, ob der Standort 15 Minuten lang verwendet werden darf. */
export default function LocationPrompt() {
  const open = useLocationPrompt();
  const settings = useSettings();
  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={() => answerLocationPrompt(false)}>
      <div className="modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Standort verwenden?</h2>
        </div>
        <p>Darf {assistantName(settings)} deinen Standort 15 Minuten lang für Routenfragen verwenden? Er wird nicht gespeichert.</p>
        <div className="prompt-actions">
          <button type="button" className="btn" onClick={() => answerLocationPrompt(true)}>15 Minuten erlauben</button>
          <button type="button" className="btn" onClick={() => answerLocationPrompt(false)}>Ohne Standort</button>
        </div>
      </div>
    </div>
  );
}
