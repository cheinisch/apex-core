import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { NextcloudStatus, ProfileDoc, TelegramStatus, VaneStatus } from '../lib/types';
import type { OllamaModel } from '../lib/ollama';
import { OllamaSettingsModal, type OllamaStatus } from '../components/OllamaSettingsModal';
import { VaneSettingsModal, type VaneConnStatus } from '../components/VaneSettingsModal';
import { TelegramSettingsModal, type TelegramFeedback } from '../components/TelegramSettingsModal';
import { LocationSettingsModal } from '../components/LocationSettingsModal';
import { NextcloudSettingsModal } from '../components/NextcloudSettingsModal';
import { saveSettings, useSettings, useSettingsHydrated, type Settings } from '../lib/settings';

/** Alle IANA-Zeitzonen des Browsers; fällt auf eine kurze Liste zurück, falls die Browser-Funktion fehlt. */
function timezoneOptions(current: string): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
  const all = intl.supportedValuesOf?.('timeZone') ?? ['Europe/Berlin', 'Europe/London', 'America/New_York', 'UTC'];
  return all.includes(current) ? all : [current, ...all];
}

export function Settings() {
  const s = useSettings();
  const hydrated = useSettingsHydrated();
  const [url, setUrl] = useState(s.ollamaUrl);
  const [prompt, setPrompt] = useState(s.systemPrompt);
  const [vaneHost, setVaneHost] = useState(s.vaneHost);
  const [vanePort, setVanePort] = useState(s.vanePort);
  const [vaneStatus, setVaneStatus] = useState<VaneConnStatus>({ kind: 'idle' });
  const [vaneInfo, setVaneInfo] = useState<VaneStatus | null>(null);
  const [ncOpen, setNcOpen] = useState(false);
  const [nc, setNc] = useState<NextcloudStatus>({ configured: false, url: '', username: '' });
  const loadNc = useCallback(() => {
    void api.nextcloud().then(setNc);
  }, []);
  useEffect(() => {
    loadNc();
  }, [loadNc]);
  const [profile, setProfile] = useState<ProfileDoc>({ exists: false, content: '', updatedAt: null });
  const [profileText, setProfileText] = useState('');
  const [profileStatus, setProfileStatus] = useState('');
  useEffect(() => {
    void api.profile().then((d) => {
      setProfile(d);
      setProfileText(d.content);
    });
  }, []);
  const profileDirty = profileText !== profile.content;
  const [assistLog, setAssistLog] = useState<{ role: 'user' | 'assistant'; content: string }[]>([]);
  const [assistInput, setAssistInput] = useState('');
  const [assistBusy, setAssistBusy] = useState(false);
  async function sendAssist() {
    const text = assistInput.trim();
    if (!text || assistBusy) return;
    const history = assistLog.slice(-10);
    setAssistLog((l) => [...l, { role: 'user', content: text }]);
    setAssistInput('');
    setAssistBusy(true);
    try {
      const r = await api.profileAssist(text, history);
      setAssistLog((l) => [...l, { role: 'assistant', content: r.reply }]);
      if (r.content !== null) {
        setProfileText(r.content);
        setProfileStatus('Vorschlag im Editor übernommen – noch nicht gespeichert.');
      }
    } catch (err) {
      setAssistLog((l) => [...l, { role: 'assistant', content: `Fehler: ${(err as Error).message}` }]);
    } finally {
      setAssistBusy(false);
    }
  }
  async function saveProfile() {
    try {
      const d = await api.saveProfile(profileText);
      setProfile(d);
      setProfileText(d.content);
      setProfileStatus(d.exists ? 'Gespeichert.' : 'Leer gespeichert – Datei entfernt.');
    } catch (err) {
      setProfileStatus(`Nicht gespeichert: ${(err as Error).message}`);
    }
  }

  // Einstellungen kommen jetzt aus dem Core (SQLite) und sind beim ersten Rendern hier noch nicht
  // da (siehe lib/settings.ts#hydrate) – sobald sie eintreffen, die Eingabefelder einmal nachziehen.
  useEffect(() => {
    if (!hydrated) return;
    setUrl(s.ollamaUrl);
    setPrompt(s.systemPrompt);
    setVaneHost(s.vaneHost);
    setVanePort(s.vanePort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<OllamaStatus>({ kind: 'idle' });
  const [modalOpen, setModalOpen] = useState(false);
  const [vaneOpen, setVaneOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [tgOpen, setTgOpen] = useState(false);
  const [tgStatus, setTgStatus] = useState<TelegramStatus>({ configured: false, chatId: null, botName: null });
  const [tgFeedback, setTgFeedback] = useState<TelegramFeedback>({ kind: 'idle' });

  useEffect(() => {
    void api.telegramStatus().then(setTgStatus);
  }, []);

  async function connectTelegram(token: string, chatId: string) {
    setTgFeedback({ kind: 'loading', text: 'Prüft …' });
    try {
      const st = await api.telegramConnect(token, chatId);
      setTgStatus(st);
      setTgFeedback({ kind: 'ok', text: `Verbunden als @${st.botName ?? 'Bot'}` });
    } catch (e) {
      setTgFeedback({ kind: 'error', text: (e as Error).message });
    }
  }

  async function testTelegram() {
    setTgFeedback({ kind: 'loading', text: 'Sendet …' });
    try {
      await api.telegramTest();
      setTgFeedback({ kind: 'ok', text: 'Testnachricht gesendet' });
    } catch (e) {
      setTgFeedback({ kind: 'error', text: (e as Error).message });
    }
  }

  async function disconnectTelegram() {
    await api.telegramDisconnect();
    setTgStatus({ configured: false, chatId: null, botName: null });
    setTgFeedback({ kind: 'idle' });
  }

  // Der Core fragt Ollama ab (Adresse kommt aus den gespeicherten Einstellungen).
  const load = useCallback(async () => {
    setStatus({ kind: 'loading', text: 'Verbinde …' });
    try {
      const { version, models: list } = await api.ollamaModels();
      setModels(list);
      setStatus({
        kind: 'ok',
        text: `Verbunden${version ? ` · Ollama ${version}` : ''} · ${list.length} ${list.length === 1 ? 'Modell' : 'Modelle'}`,
      });
    } catch (e) {
      setModels([]);
      setStatus({ kind: 'error', text: (e as Error).message });
    }
  }, []);

  // Der Core prüft Vane (Adresse aus den gespeicherten Einstellungen) und meldet, ob die Modelle passen.
  const checkVane = useCallback(async () => {
    setVaneStatus({ kind: 'loading', text: 'Prüft …' });
    try {
      const v = await api.vaneStatus();
      setVaneInfo(v);
      const parts = [
        `Verbunden · ${v.providers} Anbieter`,
        v.chatModel ? 'Chat-Modell gefunden' : 'Chat-Modell fehlt',
        v.embedModel ? 'Embedding-Modell gefunden' : 'Embedding-Modell fehlt',
      ];
      setVaneStatus({ kind: v.chatModel && v.embedModel ? 'ok' : 'error', text: parts.join(' · ') });
    } catch (e) {
      setVaneInfo(null);
      setVaneStatus({ kind: 'error', text: (e as Error).message });
    }
  }, []);

  // Beim Öffnen der Seite, sobald die gespeicherten Einstellungen da sind.
  useEffect(() => {
    if (!hydrated) return;
    if (s.ollamaUrl) void load();
    if (s.vaneHost) void checkVane();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    const v = url.trim().replace(/\/+$/, '');
    if (!v) return;
    // Erst speichern, dann laden: der Core liest die Adresse aus den Einstellungen.
    await saveSettings({ ollamaUrl: v });
    await load();
  }

  async function connectVane() {
    const host = vaneHost.trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    const port = vanePort.trim();
    setVaneHost(host);
    await saveSettings({ vaneHost: host, vanePort: port });
    await checkVane();
  }

  async function selectVaneModel(kind: 'chat' | 'embed', provider: string, model: string) {
    await saveSettings(
      kind === 'chat'
        ? { vaneChatProvider: provider, vaneChatModel: model }
        : { vaneEmbedProvider: provider, vaneEmbedModel: model },
    );
    await checkVane();
  }

  async function resetVaneModels() {
    await saveSettings({ vaneChatProvider: '', vaneChatModel: '', vaneEmbedProvider: '', vaneEmbedModel: '' });
    await checkVane();
  }

  function toggleAvailable(name: string) {
    const next = s.availableModels.includes(name)
      ? s.availableModels.filter((m) => m !== name)
      : [...s.availableModels, name];
    saveSettings({ availableModels: next });
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1>Einstellungen</h1>
      </header>

      <section className="narrow">
        <h2 className="settings-section">Modelle</h2>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Ollama</div>
            {status.text && <div className={`status small ${status.kind}`}><span className={`dot ${status.kind === 'ok' ? 'ok' : status.kind === 'error' ? 'err' : 'warn'}`} />{status.text}</div>}
          </div>
          <button type="button" className="btn" onClick={() => setModalOpen(true)}>Einstellungen</button>
        </div>

        <div className="field">
          <label className="label" htmlFor="sys-prompt">System-Prompt</label>
          <textarea id="sys-prompt" rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} onBlur={() => saveSettings({ systemPrompt: prompt })} />
          <div className="hint">Wird jedem Gespräch vorangestellt. Gespeichert beim Verlassen des Feldes.</div>
        </div>
      </section>

      <section className="narrow">
        <h2 className="settings-section">Dienste</h2>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Websuche (Vane)</div>
            {s.vaneHost
              ? vaneStatus.text && <div className={`status small ${vaneStatus.kind}`}><span className={`dot ${vaneStatus.kind === 'ok' ? 'ok' : vaneStatus.kind === 'error' ? 'err' : 'warn'}`} />{vaneStatus.text}</div>
              : <div className="status small">noch nicht gesetzt</div>}
          </div>
          <button type="button" className="btn" onClick={() => setVaneOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Telegram</div>
            <div className={`status small ${tgStatus.configured ? 'ok' : ''}`}>
              {tgStatus.configured ? `Verbunden als @${tgStatus.botName ?? 'Bot'} · Chat ${tgStatus.chatId}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setTgOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Nextcloud (Termine &amp; Aufgaben)</div>
            <div className={`status small ${nc.configured ? 'ok' : ''}`}>
              {nc.configured ? `Verbunden als ${nc.username} · ${nc.url}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setNcOpen(true)}>Einstellungen</button>
        </div>

        <RoutingSettings s={s} />
      </section>

      <section className="narrow">
        <h2 className="settings-section">Wissen</h2>

        <div className="field">
          <label className="label" htmlFor="profile-md">Wissen über mich</label>
          <textarea
            id="profile-md"
            className="profile-doc"
            rows={10}
            value={profileText}
            placeholder={'# Über mich\n\n- Name: …\n- Wohnort: …\n- Vorlieben: …'}
            onChange={(e) => setProfileText(e.target.value)}
          />
          <div className="field-row">
            <button type="button" className="btn" disabled={!profileDirty} onClick={() => void saveProfile()}>
              {profile.exists ? 'Speichern' : 'Anlegen'}
            </button>
            <span className="status small">
              {profileStatus || (profile.exists ? `Datei vorhanden · zuletzt geändert ${new Date(profile.updatedAt ?? '').toLocaleString('de-DE')}` : 'noch nicht angelegt')}
            </span>
          </div>
          <div className="hint">Markdown, wird als data/profile.md auf dem Core gespeichert. Ist „Wissen im Chat verwenden“ an, liest Apex es bei jeder Antwort mit.</div>

          <div className="assist">
            <div className="assist-log">
              {assistLog.length === 0 && <div className="status small">Sag mir, was ich über dich festhalten oder ändern soll – ich schlage eine Fassung im Editor vor, gespeichert wird erst mit „Speichern“.</div>}
              {assistLog.map((m, i) => (
                <div key={i} className={`assist-msg ${m.role}`}>
                  <span className="label">{m.role === 'user' ? 'Du' : 'Assistent'}</span>
                  <div className="status small">{m.content}</div>
                </div>
              ))}
              {assistBusy && <div className="status small">Assistent denkt nach …</div>}
            </div>
            <form className="field-row" onSubmit={(e) => { e.preventDefault(); void sendAssist(); }}>
              <input
                aria-label="Nachricht an den Assistenten"
                placeholder="z. B. Ich wohne in Geisenheim und arbeite als Entwickler"
                value={assistInput}
                onChange={(e) => setAssistInput(e.target.value)}
              />
              <button type="submit" className="btn" disabled={assistBusy || !assistInput.trim()}>Senden</button>
            </form>
          </div>
        </div>

        <div className="field">
          <span className="label">Lokales Wissen</span>
          <label className="status small" htmlFor="auto-memory">
            <input
              id="auto-memory"
              type="checkbox"
              checked={s.autoMemory}
              onChange={(e) => saveSettings({ autoMemory: e.target.checked })}
            />{' '}
            Wichtiges aus Gesprächen automatisch speichern
          </label>
          <br />
          <label className="status small" htmlFor="use-profile">
            <input
              id="use-profile"
              type="checkbox"
              checked={s.useProfile}
              onChange={(e) => saveSettings({ useProfile: e.target.checked })}
            />{' '}
            „Wissen über mich“ im Chat verwenden
          </label>
          <div className="hint">Der Gedächtnis-Agent prüft jede Antwort und legt nur dauerhaft Wichtiges in „Wissen“ ab. Gesundheits-, Finanz- und Zugangsdaten werden nicht gespeichert.</div>
        </div>

        <div className="field">
          <label className="label" htmlFor="timezone">Zeitzone</label>
          <select id="timezone" className="tz-select" value={s.timezone} onChange={(e) => saveSettings({ timezone: e.target.value })}>
            {timezoneOptions(s.timezone).map((tz) => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
          <div className="hint">Gilt für Termine und Aufgaben in Nextcloud, wenn keine Zeitzone angegeben ist.</div>
        </div>

        <div className="field">
          <label className="label" htmlFor="task-notify">Fällige Aufgaben anzeigen über</label>
          <select
            id="task-notify"
            value={s.taskNotify}
            onChange={(e) => saveSettings({ taskNotify: e.target.value as Settings['taskNotify'] })}
          >
            <option value="telegram">Telegram</option>
            <option value="web">Web-Oberfläche</option>
            <option value="both">Telegram und Web-Oberfläche</option>
          </select>
          <div className="hint">Telegram braucht einen verbundenen Bot. In der Web-Oberfläche sind überfällige Aufgaben markiert.</div>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Standort</div>
            <div className="status small">
              {s.homeName ? `${s.homeName} · ${s.homeLat?.toFixed(2)}, ${s.homeLon?.toFixed(2)}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setLocationOpen(true)}>Einstellungen</button>
        </div>
      </section>

      <OllamaSettingsModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        url={url}
        onUrlChange={setUrl}
        onConnect={connect}
        status={status}
        models={models}
        currentModel={s.model}
        availableModels={s.availableModels}
        onSelectModel={(name) => saveSettings({ model: name })}
        onToggleAvailable={toggleAvailable}
      />
      <VaneSettingsModal
        open={vaneOpen}
        onClose={() => setVaneOpen(false)}
        host={vaneHost}
        port={vanePort}
        onHostChange={setVaneHost}
        onPortChange={setVanePort}
        onConnect={connectVane}
        status={vaneStatus}
        info={vaneInfo}
        onSelect={selectVaneModel}
        onReset={resetVaneModels}
      />
      <NextcloudSettingsModal
        open={ncOpen}
        onClose={() => setNcOpen(false)}
        status={nc}
        onChanged={loadNc}
      />
      <TelegramSettingsModal
        open={tgOpen}
        onClose={() => setTgOpen(false)}
        status={tgStatus}
        feedback={tgFeedback}
        onConnect={connectTelegram}
        onTest={testTelegram}
        onDisconnect={disconnectTelegram}
      />
      <LocationSettingsModal open={locationOpen} onClose={() => setLocationOpen(false)} />
    </div>
  );
}

/** Routen- und Geocoding-Dienste für den Routen-Agenten. Adressen speichern beim Verlassen des Feldes. */
function RoutingSettings({ s }: { s: Settings }) {
  const [routeUrl, setRouteUrl] = useState(s.routingUrl);
  const [geoUrl, setGeoUrl] = useState(s.geocoderUrl);
  useEffect(() => setRouteUrl(s.routingUrl), [s.routingUrl]);
  useEffect(() => setGeoUrl(s.geocoderUrl), [s.geocoderUrl]);
  const commit = (key: 'routingUrl' | 'geocoderUrl', value: string) => {
    const v = value.trim();
    if (v !== s[key]) void saveSettings({ [key]: v } as Partial<Settings>);
  };
  return (
    <>
      <div className="field">
        <label className="label" htmlFor="routing-provider">Routen-Dienst</label>
        <select
          id="routing-provider"
          value={s.routingProvider}
          onChange={(e) => void saveSettings({ routingProvider: e.target.value as Settings['routingProvider'] })}
        >
          <option value="osrm">OSRM</option>
          <option value="valhalla">Valhalla</option>
        </select>
        <input
          id="routing-url"
          type="url"
          value={routeUrl}
          placeholder={s.routingProvider === 'osrm' ? 'leer = öffentlicher Demo-Server' : 'z. B. http://valhalla:8002'}
          onChange={(e) => setRouteUrl(e.target.value)}
          onBlur={() => commit('routingUrl', routeUrl)}
        />
        <select
          id="routing-profile"
          aria-label="Fortbewegungsart"
          value={s.routingProfile}
          onChange={(e) => void saveSettings({ routingProfile: e.target.value as Settings['routingProfile'] })}
        >
          <option value="driving">Auto</option>
          <option value="cycling">Fahrrad</option>
          <option value="walking">zu Fuß</option>
        </select>
        <div className="hint">Der öffentliche OSRM-Demo-Server rechnet nur Auto-Routen. Für Rad und Fußweg eine eigene Instanz angeben.</div>
      </div>

      <div className="field">
        <label className="label" htmlFor="geocoder-provider">Geocoder</label>
        <select
          id="geocoder-provider"
          value={s.geocoderProvider}
          onChange={(e) => void saveSettings({ geocoderProvider: e.target.value as Settings['geocoderProvider'] })}
        >
          <option value="nominatim">Nominatim (OpenStreetMap)</option>
          <option value="photon">Photon</option>
        </select>
        {s.geocoderProvider === 'photon' && (
          <input
            id="geocoder-url"
            type="url"
            value={geoUrl}
            placeholder="z. B. http://photon:2322"
            onChange={(e) => setGeoUrl(e.target.value)}
            onBlur={() => commit('geocoderUrl', geoUrl)}
          />
        )}
        <div className="hint">Photon braucht eine eigene Instanz. Nominatim ist öffentlich und an Nutzungsbedingungen gebunden.</div>
      </div>
    </>
  );
}
