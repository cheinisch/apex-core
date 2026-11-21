import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { MailStatus, NetworkInterfaces, NextcloudStatus, ProfileDoc, ProfileInterviewStep, TelegramStatus, VaneStatus } from '../lib/types';
import type { OllamaModel } from '../lib/ollama';
import { OllamaSettingsModal, type OllamaStatus } from '../components/OllamaSettingsModal';
import { VaneSettingsModal, type VaneConnStatus } from '../components/VaneSettingsModal';
import { TelegramSettingsModal, type TelegramFeedback } from '../components/TelegramSettingsModal';
import { LocationSettingsModal } from '../components/LocationSettingsModal';
import { NextcloudSettingsModal } from '../components/NextcloudSettingsModal';
import { RoutingSettingsModal, GeocoderSettingsModal } from '../components/RoutingSettingsModal';
import { MailSettingsModal } from '../components/MailSettingsModal';
import { AccountSection } from '../components/AccountSection';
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
    void api.mailStatus().then(setMail);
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
  const [interview, setInterview] = useState<(ProfileInterviewStep & { asked: string[] }) | null>(null);
  const [interviewAnswer, setInterviewAnswer] = useState('');
  const [interviewBusy, setInterviewBusy] = useState(false);
  async function startProfileInterview() {
    setInterviewAnswer('');
    try {
      const r = await api.profileInterviewStart();
      setInterview({ ...r, asked: r.question ? [r.question] : [] });
    } catch (err) {
      setProfileStatus(`Fehler: ${(err as Error).message}`);
    }
  }
  async function answerProfileInterview(skip: boolean) {
    if (!interview || interview.done || interviewBusy) return;
    setInterviewBusy(true);
    try {
      const r = await api.profileInterviewAnswer({
        step: interview.step,
        title: interview.title ?? '',
        question: interview.question ?? '',
        answer: skip ? null : interviewAnswer,
        draft: profileText,
        asked: interview.asked,
      });
      if (r.content !== null) {
        setProfileText(r.content);
        setProfileStatus('Vorschlag im Editor übernommen – noch nicht gespeichert.');
      }
      setInterview({ ...r, asked: r.question && !r.done ? [...interview.asked, r.question] : interview.asked });
      setInterviewAnswer('');
    } catch (err) {
      setProfileStatus(`Fehler: ${(err as Error).message}`);
    } finally {
      setInterviewBusy(false);
    }
  }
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
  const [routingOpen, setRoutingOpen] = useState(false);
  const [nics, setNics] = useState<NetworkInterfaces | null>(null);
  useEffect(() => {
    api.networkInterfaces().then(setNics).catch(() => setNics(null));
  }, []);
  const [mailOpen, setMailOpen] = useState(false);
  const [mail, setMail] = useState<MailStatus>({ configured: false, keyMissing: false, host: '', port: 993, ssl: true, username: '' });
  const [geocoderOpen, setGeocoderOpen] = useState(false);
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
        <AccountSection />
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

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Postfach (IMAP, nur lesen)</div>
            <div className={`status small ${mail.configured ? 'ok' : ''}`}>
              {mail.configured ? `${mail.username} · ${mail.host}:${mail.port}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setMailOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Netzwerkkarte (Chromecast-Suche)</div>
            {nics && nics.interfaces.length > 1 ? (
              <select
                className="model-select"
                value={s.chromecastInterface}
                onChange={(e) => saveSettings({ chromecastInterface: e.target.value })}
              >
                <option value="">Standard</option>
                {nics.interfaces.map((n) => (
                  <option key={n.ip} value={n.ip}>{n.name} · {n.ip}</option>
                ))}
              </select>
            ) : (
              <div className="status small">
                {nics?.interfaces[0] ? `${nics.interfaces[0].name} · ${nics.interfaces[0].ip}` : 'nicht ermittelbar'}
              </div>
            )}
          </div>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Routen-Dienst</div>
            <div className="status small">
              {s.routingProvider === 'osrm' ? 'OSRM' : 'Valhalla'}
              {s.routingUrl ? ` · ${s.routingUrl}` : ' · öffentlicher Demo-Server'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setRoutingOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Geocoder</div>
            <div className="status small">
              {s.geocoderProvider === 'photon' ? `Photon${s.geocoderUrl ? ` · ${s.geocoderUrl}` : ''}` : 'Nominatim (OpenStreetMap)'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setGeocoderOpen(true)}>Einstellungen</button>
        </div>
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

          <div className="field">
            {!interview && (
              <button type="button" className="btn" onClick={() => void startProfileInterview()}>Geführt einrichten</button>
            )}
            {interview && !interview.done && (
              <div className="assist">
                <div className="label">Frage {interview.step + 1} · {interview.title}</div>
                <div className="status small">{interview.question}</div>
                <textarea
                  rows={3}
                  value={interviewAnswer}
                  disabled={interviewBusy}
                  onChange={(e) => setInterviewAnswer(e.target.value)}
                />
                <div className="field-row">
                  <button type="button" className="btn" disabled={interviewBusy || !interviewAnswer.trim()} onClick={() => void answerProfileInterview(false)}>Weiter</button>
                  <button type="button" className="btn" disabled={interviewBusy} onClick={() => void answerProfileInterview(true)}>Überspringen</button>
                  <button type="button" className="btn" disabled={interviewBusy} onClick={() => setInterview(null)}>Abbrechen</button>
                </div>
              </div>
            )}
            {interview?.done && (
              <div className="assist">
                <div className="status small">Fertig. Prüfe die Fassung im Editor und klicke auf „Speichern“. Abbrechen behält bereits eingearbeitete Antworten im Editor.</div>
                <button type="button" className="btn" onClick={() => setInterview(null)}>Schließen</button>
              </div>
            )}
          </div>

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
      <MailSettingsModal open={mailOpen} onClose={() => setMailOpen(false)} status={mail} onChanged={() => void api.mailStatus().then(setMail)} />
      <RoutingSettingsModal open={routingOpen} onClose={() => setRoutingOpen(false)} s={s} />
      <GeocoderSettingsModal open={geocoderOpen} onClose={() => setGeocoderOpen(false)} s={s} />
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
