import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Memory as MemoryItem, Project } from '../lib/types';

const fmt = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: 'short', year: 'numeric' });

export function Memory() {
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');

  async function load() {
    setItems(await api.memories());
  }
  useEffect(() => { load(); api.projects().then(setProjects); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !content.trim() || saving) return;
    setSaving(true);
    await api.createMemory({
      title: title.trim(),
      content: content.trim(),
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      projectId: projectId || null,
    });
    setTitle(''); setContent(''); setTags(''); setProjectId('');
    setSaving(false);
    load();
  }

  async function changeProject(id: string, value: string) {
    const next = value || null;
    setItems((l) => l?.map((m) => (m.id === id ? { ...m, projectId: next } : m)) ?? l);
    await api.setMemoryProject(id, next);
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
                <select className="mem-project" value={m.projectId ?? ''} onChange={(e) => changeProject(m.id, e.target.value)} aria-label="Projekt">
                  <option value="">Global</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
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
          <div className="field-row" style={{ marginTop: 10 }}>
            <select value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Projekt">
              <option value="">Global (alle Chats)</option>
              {projects.map((p) => <option key={p.id} value={p.id}>Nur Projekt: {p.name}</option>)}
            </select>
          </div>
          <button type="submit" className="btn" style={{ marginTop: 14 }} disabled={saving || !title.trim() || !content.trim()}>
            {saving ? 'Speichert …' : 'Speichern'}
          </button>
        </form>
      </div>
    </div>
  );
}
