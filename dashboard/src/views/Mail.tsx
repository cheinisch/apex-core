import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { MailMessage, MailStatus, MailSummary } from '../lib/types';

const fmt = (raw: string) => {
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
};

/** Postfach nur lesen (Ordner INBOX): neueste Nachrichten, Klick zeigt den Klartext. */
export function Mail() {
  const [status, setStatus] = useState<MailStatus | null>(null);
  const [list, setList] = useState<MailSummary[] | null>(null);
  const [open, setOpen] = useState<MailMessage | null>(null);
  const [error, setError] = useState('');

  async function loadList() {
    setError('');
    try {
      setList(await api.mailMessages());
    } catch (err) {
      setError((err as Error).message);
      setList([]);
    }
  }

  useEffect(() => {
    void api.mailStatus().then((s) => {
      setStatus(s);
      if (s.configured) void loadList();
    });
  }, []);

  async function viewMessage(uid: number) {
    setError('');
    try {
      setOpen(await api.mailMessage(uid));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const header = (
    <header className="page-head">
      <div className="label">Kommunikation</div>
      <h1>Postfach</h1>
    </header>
  );

  if (status && !status.configured) {
    return (
      <div className="page">
        {header}
        <div className="empty">Das Postfach ist noch nicht verbunden. Zugangsdaten unter Einstellungen → Dienste eintragen.</div>
      </div>
    );
  }

  return (
    <div className="page">
      {header}
      <div className="grid">
        <section>
          <div className="field-row">
            <div className="label section-label grow">{list?.length ?? 0} Nachrichten im Posteingang</div>
            <button type="button" className="btn" onClick={() => void loadList()}>Aktualisieren</button>
          </div>
          {error && <div className="status error"><span className="dot err" />{error}</div>}
          {list === null && <div className="empty">Lädt …</div>}
          {list?.map((m) => (
            <button type="button" key={m.uid} className="mem-card mail-item" onClick={() => void viewMessage(m.uid)}>
              <div className="mem-head">
                <span className="title">{m.unseen ? '● ' : ''}{m.subject || '(ohne Betreff)'}</span>
              </div>
              <div className="mem-foot">
                <span className="muted">{m.from}</span>
                <span className="mono muted grow" style={{ textAlign: 'right' }}>{fmt(m.date)}</span>
              </div>
            </button>
          ))}
        </section>

        <section>
          {open ? (
            <div className="field">
              <div className="label">Nachricht</div>
              <h2>{open.subject || '(ohne Betreff)'}</h2>
              <div className="status small">{open.from} · {fmt(open.date)}</div>
              <pre className="mail-body">{open.body}</pre>
              {open.truncated && <div className="hint">Gekürzt angezeigt.</div>}
            </div>
          ) : (
            <div className="empty">Eine Nachricht auswählen.</div>
          )}
        </section>
      </div>
    </div>
  );
}
