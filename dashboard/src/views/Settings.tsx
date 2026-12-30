import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { Astronomy, Launches, NewsFeed, McpServer, MailStatus, NetworkInterfaces, NextcloudStatus, PushStatus, TelegramStatus, VaneStatus } from '../lib/types';
import type { OllamaModel } from '../lib/ollama';
import { OllamaSettingsModal, type OllamaStatus } from '../components/OllamaSettingsModal';
import { VaneSettingsModal, type VaneConnStatus } from '../components/VaneSettingsModal';
import { FirecrawlSettingsModal } from '../components/FirecrawlSettingsModal';
import { VoiceboxSettingsModal } from '../components/VoiceboxSettingsModal';
import { OpenAiTtsSettingsModal } from '../components/OpenAiTtsSettingsModal';
import { OpenAiSttSettingsModal } from '../components/OpenAiSttSettingsModal';
import { TelegramSettingsModal, type TelegramFeedback } from '../components/TelegramSettingsModal';
import { PushSettingsModal, type PushFeedback } from '../components/PushSettingsModal';
import { LocationSettingsModal } from '../components/LocationSettingsModal';
import { NextcloudSettingsModal } from '../components/NextcloudSettingsModal';
import { RoutingSettingsModal, GeocoderSettingsModal } from '../components/RoutingSettingsModal';
import { MailSettingsModal } from '../components/MailSettingsModal';
import { AuroraSettingsModal } from '../components/AuroraSettingsModal';
import { AstronomySettingsModal } from '../components/AstronomySettingsModal';
import { LaunchesSettingsModal } from '../components/LaunchesSettingsModal';
import { NewsSettingsModal } from '../components/NewsSettingsModal';
import { McpSettingsModal } from '../components/McpSettingsModal';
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
  const [name, setName] = useState(s.assistantName);
  const [embedModel, setEmbedModel] = useState(s.embedModel);
  const [embedUrl, setEmbedUrl] = useState(s.embedUrl);
  const [embedTest, setEmbedTest] = useState<{ kind: 'ok' | 'error' | 'busy'; text: string } | null>(null);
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
  // Verbindung zu Nextcloud beim Öffnen der Seite (und nach Änderungen) prüfen: grüner Punkt nur, wenn sie wirklich funktioniert
  const [ncConn, setNcConn] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  useEffect(() => {
    if (!nc.configured) {
      setNcConn({ kind: 'idle' });
      return;
    }
    let cancelled = false;
    setNcConn({ kind: 'busy' });
    api.testNextcloud().then(
      (r) => !cancelled && setNcConn({ kind: 'ok', text: `${r.calendars.length} Kalender` }),
      (err: Error) => !cancelled && setNcConn({ kind: 'error', text: err.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [nc.configured, nc.url, nc.username]);
  // Einstellungen kommen jetzt aus dem Core (SQLite) und sind beim ersten Rendern hier noch nicht
  // da (siehe lib/settings.ts#hydrate) – sobald sie eintreffen, die Eingabefelder einmal nachziehen.
  useEffect(() => {
    if (!hydrated) return;
    setUrl(s.ollamaUrl);
    setPrompt(s.systemPrompt);
    setName(s.assistantName);
    setEmbedModel(s.embedModel);
    setEmbedUrl(s.embedUrl);
    setVaneHost(s.vaneHost);
    setVanePort(s.vanePort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  const [models, setModels] = useState<OllamaModel[]>([]);
  const [status, setStatus] = useState<OllamaStatus>({ kind: 'idle' });
  const [modalOpen, setModalOpen] = useState(false);
  const [vaneOpen, setVaneOpen] = useState(false);
  const [voiceboxOpen, setVoiceboxOpen] = useState(false);
  const [firecrawlOpen, setFirecrawlOpen] = useState(false);
  const [firecrawlConn, setFirecrawlConn] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  const checkFirecrawl = useCallback(async () => {
    setFirecrawlConn({ kind: 'busy', text: 'Prüft …' });
    try {
      await api.firecrawlStatus();
      setFirecrawlConn({ kind: 'ok', text: 'Verbunden' });
    } catch (e) {
      setFirecrawlConn({ kind: 'error', text: (e as Error).message });
    }
  }, []);
  const [openaiTtsOpen, setOpenaiTtsOpen] = useState(false);
  const [openaiSttOpen, setOpenaiSttOpen] = useState(false);
  const [ttsConn, setTtsConn] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'error'; text?: string }>({ kind: 'idle' });
  // Aktive Sprachausgabe prüfen: grüner Punkt nur, wenn der Core sie wirklich erreicht.
  const checkTts = useCallback(async (provider: Settings['ttsProvider']) => {
    setTtsConn({ kind: 'busy', text: 'Prüft …' });
    try {
      const v = await api.ttsStatus(provider);
      setTtsConn({ kind: v.healthy ? 'ok' : 'error', text: `Verbunden${v.gpu ? ` · ${v.gpu}` : ''} · ${v.profiles.length} Stimmen` });
    } catch (e) {
      setTtsConn({ kind: 'error', text: (e as Error).message });
    }
  }, []);
  const [routingOpen, setRoutingOpen] = useState(false);
  const [nics, setNics] = useState<NetworkInterfaces | null>(null);
  useEffect(() => {
    api.networkInterfaces().then(setNics).catch(() => setNics(null));
  }, []);
  const [mailOpen, setMailOpen] = useState(false);
  const [mail, setMail] = useState<MailStatus>({ configured: false, keyMissing: false, host: '', port: 993, ssl: true, username: '' });
  const [geocoderOpen, setGeocoderOpen] = useState(false);
  const [auroraOpen, setAuroraOpen] = useState(false);
  const [astronomyOpen, setAstronomyOpen] = useState(false);
  const [launchesOpen, setLaunchesOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [newsFeeds, setNewsFeeds] = useState<NewsFeed[] | null>(null);
  const [mcpOpen, setMcpOpen] = useState(false);
  const [mcpServers, setMcpServers] = useState<McpServer[] | null>(null);
  useEffect(() => {
    void api.mcpServers().then(setMcpServers);
  }, []);
  const [locationOpen, setLocationOpen] = useState(false);
  const [sky, setSky] = useState<Astronomy | null>(null);
  const [skyError, setSkyError] = useState('');
  const [launches, setLaunches] = useState<Launches | null>(null);
  const [launchesError, setLaunchesError] = useState('');
  // Himmelsdaten kurz anzeigen, damit die Zeilen zeigen, ob die Quelle funktioniert.
  useEffect(() => {
    if (!hydrated || !s.astronomyEnabled) return;
    setSky(null);
    setSkyError('');
    api.astronomy().then(setSky).catch((e: Error) => setSkyError(e.message));
  }, [hydrated, s.astronomyEnabled, s.homeLat, s.homeLon]);
  useEffect(() => {
    if (!hydrated || !s.launchesEnabled) return;
    setLaunches(null);
    setLaunchesError('');
    api.launches().then(setLaunches).catch((e: Error) => setLaunchesError(e.message));
  }, [hydrated, s.launchesEnabled, s.launchesLimit]);
  useEffect(() => {
    void api.newsFeeds().then(setNewsFeeds);
  }, []);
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

  const [pushOpen, setPushOpen] = useState(false);
  const [push, setPush] = useState<PushStatus>({ configured: false, keyMissing: false, projectId: null, clientEmail: null, devices: 0 });
  const [pushFeedback, setPushFeedback] = useState<PushFeedback>({ kind: 'idle' });

  useEffect(() => {
    void api.pushStatus().then(setPush);
  }, []);

  async function connectPush(serviceAccount: string) {
    setPushFeedback({ kind: 'loading', text: 'Prüft bei Google …' });
    try {
      const st = await api.pushConnect(serviceAccount);
      setPush(st);
      setPushFeedback({ kind: 'ok', text: `Gespeichert für Projekt ${st.projectId}` });
    } catch (e) {
      setPushFeedback({ kind: 'error', text: (e as Error).message });
    }
  }

  async function testPush() {
    setPushFeedback({ kind: 'loading', text: 'Sendet …' });
    try {
      const r = await api.pushTest();
      setPushFeedback({ kind: 'ok', text: r.failed ? `An ${r.sent} Gerät(e) gesendet, ${r.failed} fehlgeschlagen` : `An ${r.sent} Gerät(e) gesendet` });
    } catch (e) {
      setPushFeedback({ kind: 'error', text: (e as Error).message });
    }
  }

  async function disconnectPush() {
    await api.pushDisconnect();
    setPush((p) => ({ ...p, configured: false, projectId: null, clientEmail: null }));
    setPushFeedback({ kind: 'idle' });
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
    if (s.firecrawlUrl) void checkFirecrawl();
    if (s.ttsProvider === 'openai' ? s.openaiTtsUrl : s.voiceboxHost) void checkTts(s.ttsProvider);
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

  /** Speichert die Felder und prüft dann, ob der Ollama das Embedding-Modell liefert. */
  async function testEmbed() {
    setEmbedTest({ kind: 'busy', text: 'Prüfe …' });
    try {
      await saveSettings({ embedModel: embedModel.trim(), embedUrl: embedUrl.trim() });
      const r = await api.embedTest();
      setEmbedTest({ kind: 'ok', text: `${r.model} antwortet (${r.dim} Dimensionen)` });
    } catch (e) {
      setEmbedTest({ kind: 'error', text: (e as Error).message });
    }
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
          <label className="label" htmlFor="embed-model">Embedding-Modell für die Gedächtnissuche</label>
          <input
            id="embed-model"
            type="text"
            list="embed-models"
            placeholder="z. B. nomic-embed-text (leer = nur Textsuche)"
            value={embedModel}
            onChange={(e) => setEmbedModel(e.target.value)}
            onBlur={() => saveSettings({ embedModel: embedModel.trim() })}
          />
          <datalist id="embed-models">
            {models.filter((m) => m.capabilities?.includes('embedding')).map((m) => <option key={m.name} value={m.name} />)}
          </datalist>
          <label className="label" htmlFor="embed-url" style={{ marginTop: 10 }}>Ollama-Adresse für Embeddings</label>
          <input
            id="embed-url"
            type="text"
            placeholder="leer = wie das Chat-Modell, sonst z. B. http://192.168.1.30:11434"
            value={embedUrl}
            onChange={(e) => setEmbedUrl(e.target.value)}
            onBlur={() => saveSettings({ embedUrl: embedUrl.trim() })}
          />
          <div className="settings-summary" style={{ marginTop: 10 }}>
            <button type="button" className="btn" disabled={!embedModel.trim()} onClick={() => void testEmbed()}>Verbindung testen</button>
            {embedTest && <div className={`status small ${embedTest.kind}`}><span className={`dot ${embedTest.kind === 'ok' ? 'ok' : embedTest.kind === 'error' ? 'err' : 'warn'}`} />{embedTest.text}</div>}
          </div>
          <div className="hint">Mit einem Embedding-Modell findet die Suche auch Erinnerungen mit anderen Worten. Es darf auf einem anderen Ollama laufen als das Chat-Modell. Gespeichert beim Verlassen des Feldes.</div>
        </div>

        <div className="field">
          <label className="label" htmlFor="assistant-name">Name des Assistenten</label>
          <input
            id="assistant-name"
            type="text"
            maxLength={40}
            placeholder="Apex"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => saveSettings({ assistantName: name.trim() })}
          />
          <div className="hint">So heißt der Assistent im Chat (Web und CLI), z. B. Jarvis. Leer = Apex. Gespeichert beim Verlassen des Feldes.</div>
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
            <div className="label">Websuche (Firecrawl)</div>
            {s.firecrawlUrl
              ? firecrawlConn.text && <div className={`status small ${firecrawlConn.kind}`}><span className={`dot ${firecrawlConn.kind === 'ok' ? 'ok' : firecrawlConn.kind === 'error' ? 'err' : 'warn'}`} />{firecrawlConn.text}</div>
              : <div className="status small">noch nicht gesetzt</div>}
          </div>
          <button type="button" className="btn" onClick={() => setFirecrawlOpen(true)}>Einstellungen</button>
        </div>

        <div className="hint">Websuche: Apex nutzt, was erreichbar ist, zuerst Firecrawl, sonst Vane.</div>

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
            <div className="label">Push (Android-App)</div>
            <div className={`status small ${push.configured ? 'ok' : ''}`}>
              {push.configured
                ? `Eingerichtet für ${push.projectId} · ${push.devices === 1 ? '1 Gerät' : `${push.devices} Geräte`}`
                : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setPushOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Nextcloud (Termine, Aufgaben &amp; Notizen)</div>
            <div className={`status small ${ncConn.kind === 'error' ? 'error' : ''}`}>
              {nc.configured && <span className={`dot ${ncConn.kind === 'ok' ? 'ok' : ncConn.kind === 'error' ? 'err' : 'warn'}`} />}
              {!nc.configured
                ? 'noch nicht gesetzt'
                : ncConn.kind === 'error'
                  ? `Nicht erreichbar · ${ncConn.text}`
                  : `${ncConn.kind === 'ok' ? 'Verbunden' : 'Prüfe Verbindung'} als ${nc.username} · ${nc.url}${ncConn.kind === 'ok' ? ` · ${ncConn.text}` : ''}`}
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
            <div className="label">Nachrichten (RSS)</div>
            <div className="status small">
              {newsFeeds
                ? newsFeeds.length
                  ? `${newsFeeds.filter((f) => f.active).length} von ${newsFeeds.length} Feeds aktiv`
                  : 'keine Feeds eingerichtet'
                : 'Prüft …'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setNewsOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">MCP-Server</div>
            <div className="status small">
              {mcpServers ? (mcpServers.length ? mcpServers.map((m) => m.name).join(', ') : 'keine verbunden') : 'Prüft …'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setMcpOpen(true)}>Einstellungen</button>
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
        <h2 className="settings-section">Wetter &amp; Himmel</h2>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Standort</div>
            <div className="status small">
              {s.homeName ? `${s.homeName} · ${s.homeLat?.toFixed(2)}, ${s.homeLon?.toFixed(2)}` : 'noch nicht gesetzt'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setLocationOpen(true)}>Einstellungen</button>
        </div>
        <div className="hint" style={{ marginTop: -4, marginBottom: 12 }}>
          Der Heimatstandort gilt für Wetter und Warnungen (DWD über Bright Sky, Bevölkerungsschutz über NINA/BBK) sowie für die Himmelsdaten unten.
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Nordlicht (NOAA SWPC)</div>
            <div className="status small">
              {s.auroraEnabled ? `an · meldet ab Kp ${s.auroraMinKp}` : 'aus'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setAuroraOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Astronomie (Mond, Sterne, Meteore)</div>
            <div className="status small">
              {!s.astronomyEnabled
                ? 'aus'
                : sky
                  ? `${sky.moon.phase} · ${Math.round(sky.moon.illumination)} % beleuchtet${sky.meteors[0] ? ` · nächster Meteorstrom: ${sky.meteors[0].name} in ${sky.meteors[0].daysUntil} Tagen` : ''}`
                  : skyError || 'Prüft …'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setAstronomyOpen(true)}>Einstellungen</button>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">Raketenstarts</div>
            <div className="status small">
              {!s.launchesEnabled
                ? 'aus'
                : launches
                  ? launches.launches[0]
                    ? `Nächster Start: ${launches.launches[0].name ?? 'unbekannt'}${launches.launches[0].net ? ` · ${new Date(launches.launches[0].net).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}${launches.stale ? ' (letzter Stand)' : ''}`
                    : 'keine anstehenden Starts'
                  : launchesError || 'Prüft …'}
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setLaunchesOpen(true)}>Einstellungen</button>
        </div>
      </section>

      <section className="narrow">
        <h2 className="settings-section">Sprache</h2>

        <div className="field">
          <label className="label" htmlFor="tts-provider">Anbieter</label>
          <select
            id="tts-provider"
            value={s.ttsProvider}
            onChange={(e) => {
              const provider = e.target.value as Settings['ttsProvider'];
              void saveSettings({ ttsProvider: provider });
              setTtsConn({ kind: 'idle' });
              if (provider === 'openai' ? s.openaiTtsUrl : s.voiceboxHost) void checkTts(provider);
            }}
          >
            <option value="voicebox">Voicebox</option>
            <option value="openai">OpenAI-kompatibel</option>
          </select>
        </div>

        <div className="field settings-summary">
          <div className="grow">
            <div className="label">{s.ttsProvider === 'openai' ? 'OpenAI-kompatibel' : 'Voicebox'}</div>
            {(s.ttsProvider === 'openai' ? s.openaiTtsUrl : s.voiceboxHost)
              ? ttsConn.text && <div className={`status small ${ttsConn.kind}`}><span className={`dot ${ttsConn.kind === 'ok' ? 'ok' : ttsConn.kind === 'error' ? 'err' : 'warn'}`} />{ttsConn.text}</div>
              : <div className="status small">noch nicht gesetzt</div>}
          </div>
          <button type="button" className="btn" onClick={() => (s.ttsProvider === 'openai' ? setOpenaiTtsOpen(true) : setVoiceboxOpen(true))}>Einstellungen</button>
        </div>

        <div className="field">
          <label className="label" htmlFor="stt-provider">Spracherkennung</label>
          <select id="stt-provider" value={s.sttProvider} onChange={(e) => void saveSettings({ sttProvider: e.target.value as Settings['sttProvider'] })}>
            <option value="browser">Browser</option>
            <option value="voicebox">Voicebox</option>
            <option value="openai">OpenAI-kompatibel</option>
          </select>
          <div className="hint">
            {s.sttProvider === 'browser' && 'Chrome und Edge schicken die Aufnahme zur Erkennung an den Hersteller; Firefox kann das nicht.'}
            {s.sttProvider === 'voicebox' && (s.voiceboxHost ? 'Nutzt die Voicebox-Adresse der Sprachausgabe.' : 'Zuerst oben die Voicebox-Adresse eintragen (Anbieter „Voicebox“).')}
            {s.sttProvider === 'openai' && 'Eigener Server mit der Route /audio/transcriptions.'}
            {' '}Das Mikrofon braucht HTTPS oder localhost.
          </div>
          {s.sttProvider === 'openai' && <button type="button" className="btn" onClick={() => setOpenaiSttOpen(true)}>Einstellungen</button>}
        </div>
      </section>

      <section className="narrow">
        <h2 className="settings-section">Gedächtnis</h2>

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
          <div className="hint">Fällige Aufgaben gehen immer an Browser und Smartphone. Telegram kommt zusätzlich dazu und braucht einen verbundenen Bot.</div>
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
      <AuroraSettingsModal open={auroraOpen} onClose={() => setAuroraOpen(false)} s={s} />
      <AstronomySettingsModal open={astronomyOpen} onClose={() => setAstronomyOpen(false)} s={s} />
      <NewsSettingsModal open={newsOpen} onClose={() => setNewsOpen(false)} onChange={setNewsFeeds} />
      <McpSettingsModal open={mcpOpen} onClose={() => setMcpOpen(false)} onChange={setMcpServers} />
      <LaunchesSettingsModal open={launchesOpen} onClose={() => setLaunchesOpen(false)} s={s} />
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
      <FirecrawlSettingsModal open={firecrawlOpen} onClose={() => setFirecrawlOpen(false)} s={s} onChanged={() => void checkFirecrawl()} />
      <VoiceboxSettingsModal open={voiceboxOpen} onClose={() => setVoiceboxOpen(false)} s={s} onChanged={() => void checkTts(s.ttsProvider)} />
      <OpenAiSttSettingsModal open={openaiSttOpen} onClose={() => setOpenaiSttOpen(false)} s={s} />
      <OpenAiTtsSettingsModal open={openaiTtsOpen} onClose={() => setOpenaiTtsOpen(false)} s={s} onChanged={() => void checkTts('openai')} />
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
      <PushSettingsModal
        open={pushOpen}
        onClose={() => setPushOpen(false)}
        status={push}
        feedback={pushFeedback}
        onConnect={connectPush}
        onTest={testPush}
        onDisconnect={disconnectPush}
      />
      <LocationSettingsModal open={locationOpen} onClose={() => setLocationOpen(false)} />
    </div>
  );
}
