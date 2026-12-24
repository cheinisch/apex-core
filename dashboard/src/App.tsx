import { useCallback, useEffect, useState } from 'react';
import { NavBar, type View } from './components/NavBar';
import { VoiceBar } from './components/VoiceBar';
import LocationPrompt from './components/LocationPrompt';
import { Overview } from './views/Overview';
import { ChatPage } from './views/Chat';
import { Agents } from './views/Agents';
import { Tasks } from './views/Tasks';
import { Mail } from './views/Mail';
import { Memory } from './views/Memory';
import { System } from './views/System';
import { Settings } from './views/Settings';
import { Login } from './views/Login';
import { ProfilePage } from './views/Profile';
import { api } from './lib/api';
import { usePoll } from './lib/usePoll';
import { usePresence } from './lib/presence';
import { useSettings, useSettingsHydrated, saveSettings } from './lib/settings';
import type { AgendaData, AuthStatus, CoreState, Warnings, Weather } from './lib/types';

const VIEWS: View[] = ['dashboard', 'chat', 'agents', 'tasks', 'mail', 'memory', 'system', 'profile', 'settings'];
const fromPath = (): View => {
  const v = location.pathname.replace(/^\/+/, '').split('/')[0] as View;
  return VIEWS.includes(v) ? v : 'dashboard';
};

export default function App() {
  const [view, setView] = useState<View>(fromPath);
  const [state, setState] = useState<CoreState>('standby');
  const settings = useSettings();

  const coreOnline = usePoll(api.healthz, 10000);

  const agents = usePoll(api.agents, 5000);
  const taskRuns = usePoll(api.runningTasks, 5000);
  const [taskTick, setTaskTick] = useState(0);
  const loadTasks = useCallback(() => api.tasks(), [taskTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const tasks = usePoll(loadTasks, 30000);
  // Priorisierte Liste: erst nur deren Aufgaben laden, die übrigen Listen auf Wunsch („Weitere laden“).
  const settingsReady = useSettingsHydrated();
  const [agendaAll, setAgendaAll] = useState(false);
  useEffect(() => setAgendaAll(false), [settings.agendaList]);
  const loadAgenda = useCallback(async (): Promise<AgendaData | null> => {
    if (!settingsReady) return null; // erst die gespeicherte Liste kennen, sonst würden zunächst alle Listen geladen
    return api.agenda(agendaAll ? undefined : settings.agendaList || undefined);
  }, [settingsReady, agendaAll, settings.agendaList, taskTick]);
  const agenda = usePoll(loadAgenda, 60000);
  const activity = usePoll(api.activity, 5000);
  const system = usePoll(api.system, 5000);

  // Ohne gesetzten Heimatstandort gibt es nichts abzufragen; Clock blendet das Wetter dann einfach aus.
  const loadWeather = useCallback(async (): Promise<Weather | null> => {
    if (settings.homeLat == null || settings.homeLon == null) return null;
    const w = await api.weather(settings.homeLat, settings.homeLon);
    return { ...w, place: settings.homeName || w.place };
  }, [settings.homeLat, settings.homeLon, settings.homeName]);
  const weather = usePoll(loadWeather, 600000);

  // Warnungen nur, wenn ein Standort gesetzt ist; die Übersicht zeigt dann nur an, wenn welche aktiv sind.
  const loadWarnings = useCallback(async (): Promise<Warnings | null> => {
    if (settings.homeLat == null || settings.homeLon == null) return null;
    return api.warnings(settings.homeLat, settings.homeLon);
  }, [settings.homeLat, settings.homeLon]);
  const warnings = usePoll(loadWarnings, 600000);

  useEffect(() => {
    // "/" zeigt auf die Übersicht, bekommt aber ihre eigene, echte Adresse in der Leiste.
    if (location.pathname === '/') history.replaceState(null, '', '/dashboard');
    const on = () => setView(fromPath());
    addEventListener('popstate', on);
    return () => removeEventListener('popstate', on);
  }, []);

  // Anmeldung: ohne gültige Sitzung (oder ohne eingerichtetes Konto) nur das Anmeldefenster zeigen.
  const [auth, setAuth] = useState<'checking' | 'ok' | 'setup' | 'login'>('checking');
  useEffect(() => {
    const resolve = () =>
      api.authStatus()
        .then((s: AuthStatus) => setAuth(s.authenticated ? 'ok' : s.configured ? 'login' : 'setup'))
        .catch(() => setAuth('login'));
    void resolve();
    const lost = () => void resolve();
    addEventListener('apex:auth-required', lost);
    return () => removeEventListener('apex:auth-required', lost);
  }, []);

  usePresence(auth === 'ok');

  const go = (v: View) => {
    if (location.pathname !== `/${v}`) history.pushState(null, '', `/${v}`);
    setView(v);
  };

  if (auth !== 'ok') {
    if (auth === 'checking') return null;
    return <Login mode={auth} onDone={() => location.reload()} />;
  }

  return (
    <div className="app">
      <NavBar view={view} onChange={go} />
      {view === 'dashboard' && (
        <Overview state={state} setState={setState} agents={agents} tasks={tasks} taskRuns={taskRuns} agenda={agenda} agendaList={settings.agendaList} agendaAll={agendaAll} onAgendaList={(id) => void saveSettings({ agendaList: id })} onAgendaAll={() => setAgendaAll(true)} onAgendaChanged={() => setTaskTick((n) => n + 1)} system={system} weather={weather} warnings={warnings} onOpenSettings={() => go('settings')} />
      )}
      {view === 'chat' && <ChatPage onState={setState} onOpenSettings={() => go('settings')} />}
      {view === 'agents' && <Agents agents={agents} activity={activity} />}
      {view === 'tasks' && <Tasks tasks={tasks} />}
      {view === 'mail' && <Mail />}
      {view === 'memory' && <Memory />}
      {view === 'system' && <System system={system} />}
      {view === 'profile' && <ProfilePage />}
      {view === 'settings' && <Settings />}
      {view !== 'chat' && view !== 'settings' && view !== 'profile' && (
        <VoiceBar state={state} onToggle={() => setState((s) => (s === 'listening' ? 'standby' : 'listening'))} />
      )}
      <LocationPrompt />
      {api.isDemo() && <div className="demo">DEMO-DATEN</div>}
      {coreOnline === false && (
        <div className="core-offline">
          <span className="dot err" />
          Core offline
        </div>
      )}
    </div>
  );
}
