import { Orb } from '../components/Orb';
import { Chat } from '../components/Chat';
import { Agenda } from '../components/Agenda';
import { Clock } from '../components/Clock';
import { SystemStrip } from '../components/SystemStrip';
import type { Agent, AgendaData, CoreState, SystemInfo, Task, TaskRun, Warnings, Weather } from '../lib/types';

const LABEL: Record<CoreState, string> = {
  standby: 'STANDBY', listening: 'ZUHÖREN', thinking: 'DENKT NACH', acting: 'HANDELT',
};

interface Props {
  state: CoreState;
  setState: (s: CoreState) => void;
  agents: Agent[] | null;
  tasks: Task[] | null;
  taskRuns: TaskRun[] | null;
  agenda: AgendaData | null;
  agendaList: string;
  agendaAll: boolean;
  onAgendaList: (id: string) => void;
  onAgendaAll: () => void;
  onAgendaChanged: () => void;
  system: SystemInfo | null;
  weather: Weather | null;
  warnings: Warnings | null;
  onOpenSettings: () => void;
}

export function Overview({ state, setState, agents, tasks, taskRuns, agenda, agendaList, agendaAll, onAgendaList, onAgendaAll, onAgendaChanged, system, weather, warnings, onOpenSettings }: Props) {
  return (
    <div className="overview">
      <div className="tl"><Clock weather={weather} warnings={warnings} /></div>
      <SystemStrip system={system} agents={agents} taskRuns={taskRuns} />
      <div className="center">
        <Orb state={state} />
        <div className="state">
          <div className="s">{LABEL[state]}</div>
        </div>
      </div>
      <Chat onState={setState} onOpenSettings={onOpenSettings} />
      <Agenda tasks={tasks} agenda={agenda} list={agendaList} all={agendaAll} onList={onAgendaList} onAll={onAgendaAll} onChanged={onAgendaChanged} />
    </div>
  );
}
