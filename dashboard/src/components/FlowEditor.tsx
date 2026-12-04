import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { FlowEdge, FlowNode, TaskFlow } from '../lib/types';
import {
  AGENT_OPTIONS, BLOCKS, GROUP_COLOR, GROUP_NAME, WEEKDAYS, blockOf, defaultConfig, reaches,
  type FieldDef,
} from '../lib/flowBlocks';

const MIN_H = 360;
const NW = 176;
const NH = 60;

interface Props {
  flow: TaskFlow;
  onChange: (flow: TaskFlow) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Vertikale Position eines Ausgangs am Baustein (Ja/Nein liegen übereinander). */
const outY = (h: FlowEdge['h']) => (h === 'true' ? NH * 0.3 : h === 'false' ? NH * 0.7 : NH / 2);

/** Kurzer Text unter dem Namen im Baustein. */
function summary(n: FlowNode): string {
  switch (n.type) {
    case 'trigger.schedule': return String(n.config.time ?? '');
    case 'condition.weekday': {
      const days = Array.isArray(n.config.days) ? (n.config.days as string[]) : [];
      return days.map((d) => WEEKDAYS.find((w) => w[0] === d)?.[1] ?? d).join(' ');
    }
    case 'action.agent': return AGENT_OPTIONS.find((a) => a[0] === n.config.agent)?.[1] ?? '';
    case 'action.briefing': return String(n.config.text ?? '').slice(0, 30);
    case 'action.telegram': return String(n.config.text ?? '').slice(0, 30);
    default: return '';
  }
}

/**
 * Ablauf-Editor: Bausteine auf einer Fläche verschieben und mit Ein- und Ausgängen verbinden.
 * Ausgeführt wird bisher nur das Briefing, sonst wird der Ablauf nur gespeichert.
 */
export function FlowEditor({ flow, onChange }: Props) {
  const [sel, setSel] = useState<string | null>(null);
  const [selEdge, setSelEdge] = useState<number | null>(null);
  const [connect, setConnect] = useState<{ s: string; h: FlowEdge['h'] } | null>(null);
  const [error, setError] = useState('');
  const canvasRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  // Die Fläche wächst mit, damit auch viele Bausteine untereinander passen
  const H = Math.max(MIN_H, ...flow.nodes.map((n) => n.y + NH + 24));
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const selNode = sel ? byId.get(sel) ?? null : null;
  const selBlock = selNode ? blockOf(selNode.type) : undefined;

  const setNodes = (nodes: FlowNode[]) => onChange({ ...flow, nodes });
  const setEdges = (edges: FlowEdge[]) => onChange({ ...flow, edges });
  const patchNode = (id: string, patch: Partial<FlowNode>) =>
    setNodes(flow.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)));

  function canvasWidth() {
    return canvasRef.current?.clientWidth ?? 800;
  }

  function addBlock(type: string) {
    const from = selNode;
    const width = canvasWidth();
    const id = `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const x = from
      ? clamp(from.x + NW + 40, 0, width - NW)
      : clamp(24 + (flow.nodes.length % 4) * (NW + 40), 0, width - NW);
    const y = from ? from.y : clamp(24 + Math.floor(flow.nodes.length / 4) * (NH + 30), 0, H - NH);
    const node: FlowNode = { id, type, x, y, config: defaultConfig(type) };
    setNodes([...flow.nodes, node]);
    // Neuer Baustein hängt an den ausgewählten, außer er ist ein Auslöser.
    if (from && blockOf(type)?.group !== 'trigger') {
      const handle: FlowEdge['h'] = blockOf(from.type)?.group === 'condition' ? 'true' : 'default';
      setEdges([...flow.edges, { s: from.id, t: id, h: handle }]);
    }
    setSel(id);
    setSelEdge(null);
    setError('');
  }

  function removeNode() {
    if (!sel) return;
    setNodes(flow.nodes.filter((n) => n.id !== sel));
    setEdges(flow.edges.filter((e) => e.s !== sel && e.t !== sel));
    setSel(null);
    setConnect(null);
  }

  function removeEdge() {
    if (selEdge === null) return;
    setEdges(flow.edges.filter((_, i) => i !== selEdge));
    setSelEdge(null);
  }

  function startConnect(s: string, h: FlowEdge['h']) {
    setConnect({ s, h });
    setSel(s);
    setSelEdge(null);
    setError('');
  }

  function finishConnect(t: string) {
    if (!connect) return;
    const source = connect.s;
    const target = byId.get(t);
    if (!target || t === source) return;
    if (blockOf(target.type)?.group === 'trigger') {
      setError('Auslöser haben keinen Eingang.');
      return;
    }
    if (reaches(flow.edges, t, source)) {
      setError('Diese Verbindung würde einen Kreis erzeugen.');
      return;
    }
    if (!flow.edges.some((e) => e.s === source && e.t === t && e.h === connect.h)) {
      setEdges([...flow.edges, { s: source, t, h: connect.h }]);
    }
    setConnect(null);
    setError('');
  }

  function onNodeDown(e: ReactPointerEvent<HTMLDivElement>, n: FlowNode) {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    drag.current = { id: n.id, dx: e.clientX - rect.left - n.x, dy: e.clientY - rect.top - n.y };
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel(n.id);
    setSelEdge(null);
  }

  function onNodeMove(e: ReactPointerEvent<HTMLDivElement>, n: FlowNode) {
    const d = drag.current;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!d || d.id !== n.id || !rect) return;
    const x = clamp(e.clientX - rect.left - d.dx, 0, canvasWidth() - NW);
    const y = clamp(e.clientY - rect.top - d.dy, 0, H - NH);
    patchNode(n.id, { x, y });
  }

  function field(node: FlowNode, f: FieldDef) {
    const value = node.config[f.key];
    const set = (v: unknown) => patchNode(node.id, { config: { ...node.config, [f.key]: v } });
    if (f.kind === 'time') {
      return <input type="time" className="task-date" aria-label={f.label} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
    }
    if (f.kind === 'text') {
      return <input className="flow-field" aria-label={f.label} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />;
    }
    if (f.kind === 'agent') {
      return (
        <select className="task-date" aria-label={f.label} value={String(value ?? 'weather')} onChange={(e) => set(e.target.value)}>
          {AGENT_OPTIONS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      );
    }
    const days = Array.isArray(value) ? (value as string[]) : [];
    return (
      <div className="flow-days">
        {WEEKDAYS.map(([id, label]) => {
          const on = days.includes(id);
          return (
            <button key={id} type="button" aria-pressed={on} className={`flow-day ${on ? 'on' : ''}`}
              onClick={() => set(on ? days.filter((d) => d !== id) : [...days, id])}>
              {label}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flow">
      <div className="flow-head">
        <div className="label">Ablauf</div>
        <span className="sub">
          {flow.nodes.some((n) => n.type === 'action.briefing')
            ? 'Briefing: Verbundene „Agent fragen“ sind die Quellen. Ausgeführt zum Termin bei „Morgen-Briefing erstellen“.'
            : 'Wird gespeichert, noch nicht ausgeführt.'}
        </span>
      </div>

      <div className="flow-bar">
        {BLOCKS.map((b) => (
          <button key={b.type} type="button" className="pill-sm" title={b.hint} onClick={() => addBlock(b.type)}>
            + {b.name}
          </button>
        ))}
      </div>
      <div className="flow-hint">
        {connect
          ? <>Ziel-Eingang (links) anklicken · <button type="button" className="link" onClick={() => setConnect(null)}>Abbrechen</button></>
          : 'Ausgang (rechts) anklicken, dann den Eingang (links) des Ziels.'}
        {selEdge !== null && <> · <button type="button" className="link" onClick={removeEdge}>Verbindung entfernen</button></>}
      </div>
      {error && <p className="empty" role="alert">{error}</p>}

      <div
        ref={canvasRef}
        className="flow-canvas"
        style={{ height: H }}
        onPointerDown={(e) => {
          const t = e.target as HTMLElement;
          if (t.closest('[data-node], [data-port], [data-edge]')) return;
          setSel(null);
          setSelEdge(null);
          setConnect(null);
        }}
      >
        <svg className="flow-svg">
          {flow.edges.map((e, i) => {
            const a = byId.get(e.s);
            const b = byId.get(e.t);
            if (!a || !b) return null;
            const x1 = a.x + NW;
            const y1 = a.y + outY(e.h);
            const x2 = b.x;
            const y2 = b.y + NH / 2;
            const dx = Math.max(40, (x2 - x1) / 2);
            const d = `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
            const color = e.h === 'true' ? '#3ee0a1' : e.h === 'false' ? '#f43f5e' : 'rgba(143,220,255,.55)';
            return (
              <g key={i}>
                <path d={d} fill="none" stroke={selEdge === i ? '#fbbf24' : color} strokeWidth={selEdge === i ? 3 : 2} />
                {e.h !== 'default' && <text x={x1 + 8} y={y1 - 6} fontSize="11" fill={color}>{e.h === 'true' ? 'Ja' : 'Nein'}</text>}
                <path
                  data-edge
                  d={d}
                  className="flow-hit"
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    setSelEdge(i);
                    setSel(null);
                    setConnect(null);
                  }}
                />
              </g>
            );
          })}
        </svg>

        {flow.nodes.length === 0 && (
          <div className="empty flow-empty">Noch kein Ablauf. Füge oben einen Auslöser hinzu.</div>
        )}

        {flow.nodes.map((n) => {
          const b = blockOf(n.type);
          if (!b) return null;
          const color = GROUP_COLOR[b.group];
          const isSel = n.id === sel;
          return (
            <div
              key={n.id}
              data-node
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              className={`flow-node ${isSel ? 'selected' : ''}`}
              style={{ left: n.x, top: n.y, width: NW, height: NH, borderColor: isSel ? color : undefined }}
              onPointerDown={(e) => onNodeDown(e, n)}
              onPointerMove={(e) => onNodeMove(e, n)}
              onPointerUp={() => { drag.current = null; }}
            >
              {b.group !== 'trigger' && (
                <button
                  type="button"
                  data-port
                  className="flow-port in"
                  aria-label={`Eingang ${b.name}`}
                  title="Eingang"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); finishConnect(n.id); }}
                />
              )}
              <div className="flow-node-body">
                <div className="flow-node-group" style={{ color }}>{GROUP_NAME[b.group]}</div>
                <div className="flow-node-name">{b.name}</div>
                <div className="flow-node-sum">{summary(n)}</div>
              </div>
              {b.group === 'condition' ? (
                <>
                  <button type="button" data-port className="flow-port out out-true" aria-label={`${b.name} Ja-Ausgang`} title="Ja-Ausgang"
                    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); startConnect(n.id, 'true'); }} />
                  <button type="button" data-port className="flow-port out out-false" aria-label={`${b.name} Nein-Ausgang`} title="Nein-Ausgang"
                    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); startConnect(n.id, 'false'); }} />
                </>
              ) : (
                <button type="button" data-port className="flow-port out" aria-label={`${b.name} Ausgang`} title="Ausgang"
                  onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); startConnect(n.id, 'default'); }} />
              )}
            </div>
          );
        })}
      </div>

      {selNode && selBlock && (
        <div className="flow-inspector">
          <div className="flow-inspector-head">
            <div>
              <div className="label" style={{ color: GROUP_COLOR[selBlock.group] }}>{GROUP_NAME[selBlock.group]}</div>
              <p style={{ marginTop: 6 }}>{selBlock.name}</p>
            </div>
            <button type="button" className="link" onClick={removeNode}>Baustein entfernen</button>
          </div>
          {selBlock.fields.length === 0 && <p className="sub" style={{ marginTop: 12 }}>Keine Einstellungen.</p>}
          {selBlock.fields.map((f) => (
            <div className="task-prop" key={f.key}>
              <span className="task-label">{f.label}</span>
              {field(selNode, f)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
