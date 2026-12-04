import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatDue } from '../lib/dueFormat';
import type { ScheduledMessage } from '../lib/types';

/** Vorgemerkte Nachrichten („schick mir in 5 Minuten …“). Ohne Einträge wird nichts angezeigt. */
export function ScheduledMessages() {
  const [items, setItems] = useState<ScheduledMessage[]>([]);
  const reload = useCallback(() => api.scheduledMessages().then(setItems), []);

  useEffect(() => {
    void reload();
    const timer = setInterval(() => void reload(), 15000);
    return () => clearInterval(timer);
  }, [reload]);

  async function remove(m: ScheduledMessage) {
    if (!window.confirm(`Geplanten Eintrag „${m.text}“ löschen?`)) return;
    await api.deleteScheduledMessage(m.id);
    await reload();
  }

  if (!items.length) return null;
  return (
    <div style={{ marginTop: 32 }}>
      <div className="label">Geplant</div>
      {items.map((m) => (
        <div className="row-card" key={m.id}>
          <span className="task-open">
            <span className="title">{m.text}</span>
            <span className="sub">{m.kind === 'task' ? 'Auftrag' : 'Nachricht'} · {formatDue(m.due)}</span>
          </span>
          <button type="button" className="link" onClick={() => void remove(m)}>Löschen</button>
        </div>
      ))}
    </div>
  );
}
