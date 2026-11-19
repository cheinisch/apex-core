import { useEffect, useState } from 'react';
import { Bar } from '../components/SystemStrip';
import { api } from '../lib/api';
import type { Memory as MemoryItem, SystemInfo, Task } from '../lib/types';

export function Tasks({ tasks }: { tasks: Task[] | null }) {
  return (
    <div className="page">
      <header className="page-head"><div className="label">Aufgaben</div><h1>Offen und erledigt</h1></header>
      <section className="narrow">
        {tasks?.map((t) => (
          <div className="row-card" key={t.id}>
            <span className={`check ${t.done ? 'done' : ''}`} />
            <div className="grow">
              <div className={`title ${t.done ? 'muted strike' : ''}`}>{t.title}</div>
              {t.meta && <div className="sub">{t.meta}</div>}
            </div>
            <span className="mono muted">{t.time ?? ''}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

const fmt = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' });

export function Memory() {
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);

  async function load() {
    setItems(await api.memories());
  }
  useEffect(() => { load(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    await api.createMemory({
      title: title.trim(),
      content: content.trim(),
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
    });
    setTitle(''); setContent(''); setTags('');
    setSaving(false);
    load();
  }

  async function remove(id: string) {
    setItems((l) => l?.filter((m) => m.id !== id) ?? l);
    await api.deleteMemory(id);
  }

  return (
    <div className="page">
      <header className="page-head"><div className="label">Wissen</div><h1>Zweites Gehirn</h1></header>
      <div className="grid">
        <section>
          <div className="label section-label">{items?.length ?? 0} gespeichert</div>
          {items === null && <div className="empty">Lädt …</div>}
          {items?.length === 0 && <div className="empty">Noch keine Erinnerungen angelegt.</div>}
          {items?.map((m) => (
            <div className="mem-card" key={m.id}>
              <div className="mem-head">
                <span className="title">{m.title}</span>
                <button className="link" onClick={() => remove(m.id)} aria-label="Löschen">✕</button>
              </div>
              <p className="mem-text">{m.content}</p>
              <div className="mem-foot">
                {m.tags.map((t) => <span className="tag-chip" key={t}>{t}</span>)}
                <span className="mono muted grow" style={{ textAlign: 'right' }}>{fmt(m.createdAt)}</span>
              </div>
            </div>
          ))}
        </section>

        <form className="field" onSubmit={submit}>
          <div className="label">Neue Erinnerung</div>
          <div className="field-row" style={{ marginTop: 10 }}>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titel" />
          </div>
          <textarea rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Was soll Apex sich merken?" style={{ marginTop: 10 }} />
          <div className="field-row" style={{ marginTop: 10 }}>
            <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Schlagworte, durch Komma getrennt" />
          </div>
          <button type="submit" className="btn" style={{ marginTop: 14 }} disabled={saving || !title.trim() || !content.trim()}>
            {saving ? 'Speichert …' : 'Speichern'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function System({ system }: { system: SystemInfo | null }) {
  return (
    <div className="page">
      <header className="page-head"><div className="label">System</div><h1>{system?.host ?? '—'}</h1></header>
      {system && (
        <section className="narrow">
          <Bar label="CPU" value={system.cpu} />
          <Bar label="RAM" value={system.ram} />
          <div style={{ height: 20 }} />
          {system.services.map((s) => (
            <div className="row-card" key={s.name}>
              <span className={`dot ${s.ok ? 'ok' : 'warn'}`} />
              <div className="grow title">{s.name}</div>
              <span className="mono muted">{s.value}</span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
