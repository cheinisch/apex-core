import { useState, type ReactNode } from 'react';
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

/** Schlichte Linien-Icons (Stil wie Lucide), gezeichnet in currentColor. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

/** Seitentitel: bei HTML der Inhalt von <title>, sonst nur die Sprache. */
function pageTitle(block: CodeBlockData): string {
  if (PREVIEWABLE.includes(block.lang.toLowerCase())) {
    const t = block.code.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim();
    if (t) return t;
  }
  return 'Code';
}

/** Seitenpanel mit dem vollständigen Code einer Chat-Antwort: Syntax-Highlighting, Zeilennummern, Vorschau bei HTML, Kopieren, Download und Vollbild. */
export function CodeAside({ block, onClose, docked = false }: Props) {
  const [copied, setCopied] = useState(false);
  const [full, setFull] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState<'preview' | 'source'>('source');
  const lines = highlightLines(block.code, block.lang);
  const lang = block.lang || 'text';
  const canPreview = PREVIEWABLE.includes(block.lang.toLowerCase());
  const showPreview = canPreview && view === 'preview';

  async function copy() {
    setMenuOpen(false);
    try {
      await navigator.clipboard.writeText(block.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Zwischenablage nicht verfügbar – dann bleibt der Code einfach sichtbar zum Markieren.
    }
  }

  function download() {
    setMenuOpen(false);
    const url = URL.createObjectURL(new Blob([block.code], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `code.${lang}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const classes = ['code-aside', docked ? 'docked' : '', full ? 'full' : ''].filter(Boolean).join(' ');

  return (
    <aside className={classes} aria-label="Code">
      <div className="code-aside-head">
        {canPreview && (
          <div className="effort-group aside-view" role="group" aria-label="Ansicht">
            <button type="button" className={view === 'preview' ? 'on' : ''} aria-label="Vorschau" title="Vorschau" onClick={() => setView('preview')}>
              <Icon>
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
              </Icon>
            </button>
            <button type="button" className={view === 'source' ? 'on' : ''} aria-label="Quellcode" title="Quellcode" onClick={() => setView('source')}>
              <Icon>
                <path d="m8 6-6 6 6 6M16 6l6 6-6 6" />
              </Icon>
            </button>
          </div>
        )}
        <span className="aside-title">{pageTitle(block)} <span className="muted">· {lang.toUpperCase()}</span></span>
        <span className="grow" />
        <div className="aside-split">
          <button type="button" className="btn" onClick={copy}>{copied ? 'Kopiert' : 'Kopieren'}</button>
          <button
            type="button"
            className="btn aside-caret"
            aria-label="Weitere Optionen"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon><path d="m6 9 6 6 6-6" /></Icon>
          </button>
          {menuOpen && (
            <div className="menu">
              <button type="button" onClick={copy}>Code kopieren</button>
              <button type="button" onClick={download}>Als Datei herunterladen</button>
            </div>
          )}
        </div>
        {docked && (
          <button
            type="button"
            className="icon-btn aside-icon"
            aria-label={full ? 'Normale Breite' : 'Über die ganze Breite'}
            title={full ? 'Normale Breite' : 'Über die ganze Breite'}
            onClick={() => setFull(!full)}
          >
            <Icon>
              {full ? (
                <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
              ) : (
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              )}
            </Icon>
          </button>
        )}
        <button type="button" className="icon-btn aside-icon" aria-label="Schließen" title="Schließen" onClick={onClose}>
          <Icon><path d="M6 6l12 12M18 6 6 18" /></Icon>
        </button>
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
