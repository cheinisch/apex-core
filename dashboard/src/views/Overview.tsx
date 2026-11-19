import { Orb } from '../components/Orb';
import { Chat } from '../components/Chat';
import { Agenda } from '../components/Agenda';
import { Clock, greeting } from '../components/Clock';
import { SystemStrip } from '../components/SystemStrip';
import type { Agent, CoreState, SystemInfo, Task, Weather } from '../lib/types';

const LABEL: Record<CoreState, string> = {
  standby: 'STANDBY', listening: 'ZUHÖREN', thinking: 'DENKT NACH', acting: 'HANDELT',
};

interface Props {
  state: CoreState;
  setState: (s: CoreState) => void;
  agents: Agent[] | null;
  tasks: Task[] | null;
  system: SystemInfo | null;
  weather: Weather | null;
}

export function Overview({ state, setState, agents, tasks, system, weather }: Props) {
  return (
    <div className="overview">
      <div className="tl"><Clock weather={weather} /></div>
      <SystemStrip system={system} agents={agents} />
      <div className="center">
        <Orb state={state} />
        <div className="state">
          <div className="s">{LABEL[state]}</div>
          <div className="g">{greeting()}</div>
        </div>
      </div>
      <Chat onState={setState} />
      <Agenda tasks={tasks} />
    </div>
  );
}
