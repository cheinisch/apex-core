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

const VIEWS: View[] = ['dashboard', 'chat', 'agents', 'tasks', 'memory', 'system', 'settings'];
const fromPath = (): View => {
  const v = location.pathname.replace(/^\/+/, '').split('/')[0] as View;
  return VIEWS.includes(v) ? v : 'dashboard';
};

export default function App() {
  const [view, setView] = useState<View>(fromPath);
  const [state, setState] = useState<CoreState>('standby');

  const agents = usePoll(api.agents);
  const tasks = usePoll(api.tasks, 30000);
  const activity = usePoll(api.activity, 5000);
  const system = usePoll(api.system, 5000);
  const weather = usePoll(api.weather, 600000);

  useEffect(() => {
    // "/" zeigt auf die Übersicht, bekommt aber ihre eigene, echte Adresse in der Leiste.
    if (location.pathname === '/') history.replaceState(null, '', '/dashboard');
    const on = () => setView(fromPath());
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);

  const go = (v: View) => {
    if (location.pathname !== `/${v}`) history.pushState(null, '', `/${v}`);
    setView(v);
  };

  return (
    <div className="app">
      <NavBar view={view} onChange={go} />
      {view === 'dashboard' && (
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
