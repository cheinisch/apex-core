import type { CoreState } from '../lib/types';

export function VoiceBar({ state, onToggle }: { state: CoreState; onToggle: () => void }) {
  const on = state === 'listening';
  const bars = Array.from({ length: 28 }, (_, i) => i);
  return (
    <div className={`voice ${on ? 'live' : ''}`}>
      <div className="wave r">{bars.map((i) => <span key={i} style={{ animationDelay: `${i * 0.06}s` }} />)}</div>
      <button className={`mic ${on ? 'on' : ''}`} onClick={onToggle} aria-label="Mikrofon">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      <div className="wave">{bars.map((i) => <span key={i} style={{ animationDelay: `${i * 0.06}s` }} />)}</div>
    </div>
  );
}
