import { useState } from 'react';
import type { CodeBlockData } from '../lib/markdown';

/** Seitenpanel mit dem vollständigen Code einer Chat-Antwort, mit Zeilennummern und Kopieren-Knopf. */
export function CodeAside({ block, onClose }: { block: CodeBlockData; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const lines = block.code.split('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(block.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Zwischenablage nicht verfügbar – dann bleibt der Code einfach sichtbar zum Markieren.
    }
  }

  return (
    <aside className="code-aside" aria-label="Code">
      <div className="code-aside-head">
        <span className="mono">{block.lang || 'Text'} · {lines.length} Zeilen</span>
        <span className="grow" />
        <button type="button" className="link" onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button>
        <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
      </div>
      <pre className="code-aside-body">
        <code>
          {lines.map((l, i) => (
            <span key={i} className="code-line">
              <span className="ln">{i + 1}</span>
              {l}
            </span>
          ))}
        </code>
      </pre>
    </aside>
  );
}
