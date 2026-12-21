import { dictationSupported, toggleDictation, useDictating } from '../lib/dictation';

/** Kleiner Mikrofon-Knopf neben dem Eingabefeld; fehlt, wenn der Browser keine Spracheingabe hat. */
export function DictateButton() {
  const on = useDictating();
  if (!dictationSupported()) return null;
  return (
    <button
      type="button"
      className={`dictate ${on ? 'on' : ''}`}
      onClick={toggleDictation}
      aria-label={on ? 'Diktat beenden' : 'Diktieren'}
      title={on ? 'Diktat beenden' : 'Diktieren'}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    </button>
  );
}
