import { useEffect, useState } from 'react';
import { NavBar, type View } from './components/NavBar';
import { VoiceBar } from './components/VoiceBar';
import { Overview } from './views/Overview';
import { ChatPage } from './views/Chat';
import { Agents } from './views/Agents';
import { Tasks } from './views/Tasks';
import { Memory } from './views/Memory';
import { System } from './views/System';
import { Settings } from './views/Settings';
import { api } from './lib/api';
import { usePoll } from './lib/usePoll';
import type { CoreState } from './lib/types';

const VIEWS: View[] = ['overview', 'chat', 'agents', 'tasks', 'memory', 'system', 'settings'];
const fromHash = (): View => {
  const h = location.hash.slice(1) as View;
  return VIEWS.includes(h) ? h : 'overview';
};

export default function App() {
  const [view, setView] = useState<View>(fromHash);
  const [state, setState] = useState<CoreState>('standby');

  const agents = usePoll(api.agents);
  const tasks = usePoll(api.tasks, 30000);
  const activity = usePoll(api.activity, 5000);
  const system = usePoll(api.system, 5000);
  const weather = usePoll(api.weather, 600000);

  useEffect(() => {
    const on = () => setView(fromHash());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  const go = (v: View) => {
    location.hash = v === 'overview' ? '' : v;
    setView(v);
  };

  return (
    <div className="app">
      <NavBar view={view} onChange={go} />
      {view === 'overview' && (
        <Overview state={state} setState={setState} agents={agents} tasks={tasks} system={system} weather={weather} onOpenSettings={() => go('settings')} />
      )}
      {view === 'chat' && <ChatPage onState={setState} onOpenSettings={() => go('settings')} />}
      {view === 'agents' && <Agents agents={agents} activity={activity} />}
      {view === 'tasks' && <Tasks tasks={tasks} />}
      {view === 'memory' && <Memory />}
      {view === 'system' && <System system={system} />}
      {view === 'settings' && <Settings />}
      <VoiceBar state={state} onToggle={() => setState((s) => (s === 'listening' ? 'standby' : 'listening'))} />
      {api.isDemo() && <div className="demo">DEMO-DATEN</div>}
    </div>
  );
}
