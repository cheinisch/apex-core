import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, type Settings } from '../lib/settings';

/** Firecrawl (Websuche): Adresse, optionaler API-Schlüssel und Verbindungstest. */
export function FirecrawlSettingsModal({ open, onClose, s, onChanged }: { open: boolean; onClose: () => void; s: Settings; onChanged: () => void }) {
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setUrl(s.firecrawlUrl);
    setKey('');
    setResult(null);
    void api.firecrawlKey().then((k) => setHasKey(k.hasKey), () => setHasKey(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const u = url.trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\/[^/]/i.test(u)) return setResult({ kind: 'error', text: 'Die Adresse muss mit http:// oder https:// beginnen.' });
    try {
      await saveSettings({ firecrawlUrl: u });
      if (u && key.trim()) await api.firecrawlSaveKey(key.trim());
      setKey('');
      // Der Schlüssel gehört zur Adresse: nach einem Wechsel neu nachfragen.
      setHasKey((await api.firecrawlKey()).hasKey);
      if (u) await api.firecrawlStatus();
      setResult({ kind: 'ok', text: u ? 'Gespeichert · Verbindung steht' : 'Gespeichert' });
    } catch (err) {
      setResult({ kind: 'error', text: (err as Error).message });
    }
    onChanged();
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Firecrawl-Einstellungen</h2>
          <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
        </div>
        <form className="field" onSubmit={save}>
          <label className="label" htmlFor="fc-url">Basisadresse</label>
          <input id="fc-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://172.16.2.40:3002" />
          <label className="label" htmlFor="fc-key">API-Schlüssel (optional)</label>
          <input id="fc-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)}
            placeholder={hasKey ? 'gespeichert – leer lassen, um ihn zu behalten' : 'nur falls der Server einen verlangt'} />
          <div className="hint">Die Adresse nutzt der Apex-Core über den Tools-Dienst, nicht der Browser.</div>
          <div className="field-row">
            <button type="submit" className="btn">Speichern und prüfen</button>
            {hasKey && <button type="button" className="btn" onClick={() => void api.firecrawlDeleteKey().then(() => setHasKey(false))}>Schlüssel entfernen</button>}
          </div>
          {result && <div className={`status ${result.kind}`}><span className={`dot ${result.kind === 'ok' ? 'ok' : 'err'}`} />{result.text}</div>}
        </form>
      </div>
    </div>
  );
}
