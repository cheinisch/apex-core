import { useCallback, useEffect, useRef, useState } from 'react';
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
import { useSettings, useSettingsHydrated } from './lib/settings';
import { ensureModelLoaded, preloadModel } from './lib/modelStatus';
import type { CoreState, Warnings, Weather } from './lib/types';

const VIEWS: View[] = ['dashboard', 'chat', 'agents', 'tasks', 'memory', 'system', 'settings'];
const fromPath = (): View => {
  const v = location.pathname.replace(/^\/+/, '').split('/')[0] as View;
  return VIEWS.includes(v) ? v : 'dashboard';
};

export default function App() {
  const [view, setView] = useState<View>(fromPath);
  const [state, setState] = useState<CoreState>('standby');
  const settings = useSettings();
  const hydrated = useSettingsHydrated();

  // Einmal pro Seitenladen: sobald die Einstellungen da sind, das gewählte Modell vorab in den Speicher laden.
  const preloaded = useRef(false);
  useEffect(() => {
    if (!hydrated || preloaded.current) return;
    if (!settings.ollamaUrl || !settings.model || !settings.availableModels.includes(settings.model)) return;
    preloaded.current = true;
    void preloadModel(settings.ollamaUrl, settings.model);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, settings.ollamaUrl, settings.model, settings.availableModels]);

  // Solange die Seite offen ist: alle 60 s prüfen, ob das Modell noch geladen ist (Ollama entlädt es nach
  // Leerlauf), und ggf. nachladen. Läuft im Browser – ohne offenes Dashboard passiert hier nichts.
  useEffect(() => {
    if (!hydrated || !settings.ollamaUrl || !settings.model || !settings.availableModels.includes(settings.model)) return;
    const id = setInterval(() => void ensureModelLoaded(settings.ollamaUrl, settings.model), 60000);
    return () => clearInterval(id);
  }, [hydrated, settings.ollamaUrl, settings.model, settings.availableModels]);

  const coreOnline = usePoll(api.healthz, 10000);

  const agents = usePoll(api.agents);
  const tasks = usePoll(api.tasks, 30000);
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

  const go = (v: View) => {
    if (location.pathname !== `/${v}`) history.pushState(null, '', `/${v}`);
    setView(v);
  };

  return (
    <div className="app">
      <NavBar view={view} onChange={go} />
      {view === 'dashboard' && (
        <Overview state={state} setState={setState} agents={agents} tasks={tasks} system={system} weather={weather} warnings={warnings} onOpenSettings={() => go('settings')} />
      )}
      {view === 'chat' && <ChatPage onState={setState} onOpenSettings={() => go('settings')} />}
      {view === 'agents' && <Agents agents={agents} activity={activity} />}
      {view === 'tasks' && <Tasks tasks={tasks} />}
      {view === 'memory' && <Memory />}
      {view === 'system' && <System system={system} />}
      {view === 'settings' && <Settings />}
      <VoiceBar state={state} onToggle={() => setState((s) => (s === 'listening' ? 'standby' : 'listening'))} />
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
