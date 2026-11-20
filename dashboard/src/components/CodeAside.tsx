import { useState } from 'react';
import type { CodeBlockData } from '../lib/markdown';
import { highlightLines } from '../lib/highlight';

/** Sprachen, die sich als Vorschau im Browser darstellen lassen. */
const PREVIEWABLE = ['html', 'htm', 'svg'];

interface Props {
  block: CodeBlockData;
  onClose: () => void;
  /** Im Chat neben dem Verlauf eingeklappt (schiebt den Chat nach links) statt darüber zu liegen. */
  docked?: boolean;
}

/** Seitenpanel mit dem vollständigen Code einer Chat-Antwort: Syntax-Highlighting, Zeilennummern, Vorschau bei HTML, Kopieren und Vollbild. */
export function CodeAside({ block, onClose, docked = false }: Props) {
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [view, setView] = useState<'preview' | 'source'>('source');
  const lines = highlightLines(block.code, block.lang);
  const canPreview = PREVIEWABLE.includes(block.lang.toLowerCase());
  const showPreview = canPreview && view === 'preview';

  async function copy() {
    try {
      await navigator.clipboard.writeText(block.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Zwischenablage nicht verfügbar – dann bleibt der Code einfach sichtbar zum Markieren.
    }
  }

  const classes = ['code-aside', docked ? 'docked' : '', full ? 'full' : ''].filter(Boolean).join(' ');

  return (
    <aside className={classes} aria-label="Code">
      <div className="code-aside-head">
        <span className="mono">{block.lang || 'Text'} · {lines.length} Zeilen</span>
        <span className="grow" />
        {canPreview && (
          <div className="effort-group" role="group" aria-label="Ansicht">
            <button type="button" className={view === 'preview' ? 'on' : ''} onClick={() => setView('preview')}>Vorschau</button>
            <button type="button" className={view === 'source' ? 'on' : ''} onClick={() => setView('source')}>Quellcode</button>
          </div>
        )}
        <button type="button" className="link" onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button>
        {docked && (
          <button
            type="button"
            className="icon-btn"
            aria-label={full ? 'Normale Breite' : 'Über die ganze Breite'}
            title={full ? 'Normale Breite' : 'Über die ganze Breite'}
            onClick={() => setFull(!full)}
          >
            {full ? '⤡' : '⤢'}
          </button>
        )}
        <button type="button" className="icon-btn" aria-label="Schließen" onClick={onClose}>✕</button>
      </div>
      {showPreview ? (
        // Ohne allow-same-origin läuft das Skript in einem eigenen Ursprung und hat keinen Zugriff auf die Oberfläche.
        <iframe
          className="code-preview"
          title="Vorschau"
          srcDoc={block.code}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
        />
      ) : (
        <pre className="code-aside-body">
          <code>
            {lines.map((nodes, i) => (
              <span key={i} className="code-line">
                <span className="ln">{i + 1}</span>
                <span className="lc">{nodes.length ? nodes : ' '}</span>
              </span>
            ))}
          </code>
        </pre>
      )}
    </aside>
  );
}
