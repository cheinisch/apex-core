# AGENTS.md

Anleitung für KI-Agenten (Claude Code, Codex, Copilot u. a.), die in diesem Repository arbeiten.

## Projekt

**Apex** ist ein Agentic OS: ein selbst gehosteter Kern (`apex-core`), der mehrere spezialisierte Agenten
(Orchestrator, Recherche, Postfach, Haus, Gedächtnis …) steuert, plus ein Web-Dashboard als Oberfläche.

## Aufbau

```
dashboard/            React + Vite + TypeScript Web-Oberfläche
  src/components/     wiederverwendbare UI-Bausteine (Orb, NavBar, Chat-Widget, Agenda …); Agenda = Kachel unten rechts: heutige Nextcloud-Termine plus alle offenen Nextcloud-Aufgaben (VTODO) und Planer-Aufgaben (nach Fälligkeit, ohne Termin zuletzt), Eingabezeile „18:00 Einkaufen“ legt eine Planer-Aufgabe an; Auswahl „Priorisierte Liste“ (`settings.agendaList`) lädt zunächst nur die Nextcloud-Aufgaben dieser Liste, „Weitere laden“ die übrigen; Listen lassen sich in Einstellungen → Nextcloud per „In Agenda“ ausblenden (`settings.agendaHidden`); beim Überfahren einer Aufgabe erscheinen ✓ (erledigt) und ✕ (löschen, mit Rückfrage), bei Terminen nicht
  src/views/          jede Route ihre eigene Datei (Overview, Chat, Agents, Tasks, Memory, System, Settings)
  src/lib/api.ts      einzige Stelle für Aufrufe an den Core (/api/*), mit Demo-Fallback
  src/lib/mock.ts     Demo-Daten, wenn kein Core erreichbar ist
  src/lib/types.ts    gemeinsame Typen (Agent, Task, TaskFlow, SystemInfo …)
  src/lib/flowBlocks.ts Bausteine des Ablauf-Editors (Katalog, Felder, Startwerte, Kreiserkennung)
  src/components/VoiceboxSettingsModal.tsx Einstellungen → TTS → Voicebox: Adresse, Stimme, Sprache, Testsatz (editierbar, „Zurücksetzen“ stellt die Vorgabe wieder her, nicht gespeichert) mit Abspielen und Performance-Anzeige (Zustand, letzter Lauf, Mittelwert)
  src/components/NewsSettingsModal.tsx Einstellungen → Nachrichten: Feeds hinzufügen, bearbeiten, ein-/ausschalten, löschen
  src/components/Notifications.tsx Glocke in der Navigation: ungelesene Meldungen der Kommunikation (Kanal `web`), alle 30 s abgefragt, aufklappbar
  src/components/FlowEditor.tsx Ablauf-Editor der Aufgaben: Bausteine verschieben und verbinden (Ausgang → Eingang)
  src/lib/ollama.ts   Typen rund um Ollama (Modelle, Zustand); Zugriffe laufen über den Core
  src/lib/modelStatus.ts Zustand des Chat-Modells aus dem Core (/ollama/status), Punkt-Logik
  src/lib/presence.ts Herzschlag an den Core (`POST /presence`): Dashboard offen, geöffnetes Gespräch
  src/lib/useChat.ts  Chat-Anzeige für das Übersichts-Widget und die /chat-Seite: hängt sich an /chat/:id/stream
  src/lib/locationShare.ts Standort für Routenfragen: Nachfrage (`components/LocationPrompt.tsx`), 15 Minuten Freigabe nur im Speicher; braucht HTTPS oder localhost
  src/lib/speech.ts   Mikrofon (Aufnahme bis zur Sprechpause oder Browser-Erkennung) und Vorlesen (`createSpeaker()` spricht jeden Satz, sobald er fertig ist, auch während die Antwort noch entsteht); `voiceChat.ts` ist der Gesprächsmodus (zuhören → senden → vorlesen), Knöpfe in `components/VoiceChatControls.tsx`; das große Mikrofon der Leiste (`components/VoiceBar.tsx`) startet über `setVoiceTarget()`/`toggleVoiceTarget()` den Gesprächsmodus mit dem Chat-Widget der Übersicht (Frage einsprechen, Antwort wird vorgelesen), ohne Widget diktiert es nur
  src/lib/settings.ts Einstellungen (Ollama-Adresse, Modell, Standort, Vane-Adresse, System-Prompt), gespeichert im Core (/settings)
  Dockerfile          Multi-Stage-Build → nginx, leitet /api weiter
core/                 Rust (axum, tokio) + SQLite: der Apex-Core selbst; ein einzelnes Programm ohne Laufzeitumgebung
  src/util.rs         Fehlertyp `Fail`, Antworten (`ok()`, `bad()`), JSON-Body, Text- und Zeithelfer
  src/http.rs         ausgehende HTTP-Aufrufe, Zugriff auf den Tools-Dienst (`tools_get()`, `tools_post()`, `tools_post_long()`)
  src/prompts.rs      feste Prompts der Agenten und Assistenten
  src/assets/chat_tools.json Beschreibungen aller Chat-Werkzeuge für das Modell
  src/db.rs           SQLite-Anbindung und Migrationen, Schema in `src/schema.sql` (conversations, messages, memories, settings, projects, notifications, price_items, price_history, traces, memory_fts, memory_vectors; tasks nur noch Altbestand)
  src/routes/tasks.rs Aufgabenplaner: reiner Proxy auf `tools/` (`/planner`), einmaliger Import aus der alten Tabelle `tasks`
  src/memory_store.rs  Erinnerungen als YAML-Dateien unter `data/memory/<ID>.yml`; hält beim Schreiben/Löschen den Suchindex aktuell
  src/memory/backend.rs Treffer, Fingerabdruck und `reciprocal_rank_fusion()`
  src/memory/fts.rs   Volltextsuche mit SQLite FTS5 (BM25, Präfixsuche, deutsche Füllwörter ausgefiltert), immer verfügbar
  src/memory/vector.rs Bedeutungssuche über Embeddings aus Ollama (`/api/embed`, Modell `settings.embedModel`); Vektoren als BLOB in `memory_vectors`, Kosinus-Ähnlichkeit im Speicher
  src/memory/search.rs `search_memories(query, all, limit, allow?)`: gleicht die Indizes ab, fragt die aktiven Backends und mischt sie per RRF
  src/task_runs.rs     Gerade laufende Aufgaben (`track_task()`) für die Systemanzeige der Übersicht
  src/trace_store.rs   Spuren der Agentenläufe in der Tabelle `traces` (die letzten 2 000); geschrieben von `begin_run()` in `agent_status.rs`
  src/routes/activity.rs Route `GET /activity` („Was geschah“ im Dashboard)
  src/routes/agenda.rs Route `GET /agenda` (heutige Termine und offene Nextcloud-Aufgaben für die Agenda-Kachel, über `tools/` `/caldav/events` und `/caldav/tasks`; dazu Erledigen/Löschen einer Nextcloud-Aufgabe über `/caldav/tasks/complete` und `/caldav/tasks/delete`)
  src/nextcloud.rs    Nextcloud-Konfiguration (Zugangsdaten in `settings`, id `nextcloud`) und Prüfung der Zugangsdaten über `tools/` (`/caldav/verify`)
  src/profile_assistant.rs Assistent für „Wissen über mich“: schlägt zu einer Nachricht eine neue Fassung vor, speichert nicht
  src/profile_store.rs Wissen über mich als Markdown unter `data/profile.md` (lesen, schreiben, leer = entfernen)
  src/memory_agent.rs  Gedächtnis-Agent: prüft jede fertige Chat-Antwort auf Wichtiges (`source: "auto"`), zwei Sperren gegen Gesundheits-/Finanz-/Zugangsdaten (Prompt + Code); abschaltbar über `settings.autoMemory`
  src/project_store.rs Projekte: Index in SQLite (Tabellen `projects`, `project_tasks`, Spalte `conversations.project_id`), Beschreibung als YAML unter `data/projects/<ID>.yml`; Fortschritt wird beim Abruf aus den Aufgaben berechnet
  src/planner_client.rs Zugriff des Cores auf den Aufgabenplaner im Tools-Dienst (Liste lesen, Aufgabe anlegen)
  src/routes/projects.rs Routen `/projects*` (Liste, Detail, Anlegen, Ändern, Löschen, Aufgaben verknüpfen)
  src/mail.rs         Postfach (IMAP): Zugangsdaten AES-256-GCM verschlüsselt in `settings` (id `mail`, Verschlüsselung in `secret_box.rs`), Schlüssel aus `APEX_SECRET_KEY`; Lesen über `tools/` (`/mail/*`)
  src/routes/mail.rs  Routen `/mail*`: Status, Verbinden (prüft vor dem Speichern), Trennen, Nachrichten lesen
  src/ollama.rs       Ollama-Client (Modelle, Fähigkeiten, Laden, Chat-Stream, Titel)
  src/ollama_watch.rs  hält das gewählte Modell geladen (Start + alle 60 s)
  src/scheduler.rs    Scheduler für den Aufgabenplaner: prüft jede Minute fällige Aufgaben, meldet sie einmal über Comm (Browser und Smartphone immer, Telegram nach Einstellung) und markiert sie (`notifiedAt`, `POST /planner/tasks/:id/notified`); Ablauf wird noch nicht ausgeführt. Danach prüft er fällige Preis-Artikel (`run_due_prices()`)
  src/telegram_inbox.rs Telegram-Eingang (Long-Polling, nur konfigurierter Chat): Routenfragen werden vorgemerkt, der Bot fragt nach dem Standort; der Standort gilt nur für diese Anfrage und wird nie gespeichert oder protokolliert
  src/tools.rs        Werkzeuge für den Chat (get_weather, geocode_address, check_warnings, research, write_code, create_planner_task)
  src/agents/specialists.rs Reicht die Fachagenten Wetter, Astronomie & Weltraum (`astro`), Warnungen, Aktien, Nachrichten (`/agents/<id>`), Routen (`/agents/route`) sowie Termine, Aufgaben und Notizen (`/agents/calendar`, mit den Nextcloud-Zugangsdaten nur für diese Anfrage) an `tools/` durch. Chat-Werkzeuge `ask_<id>_agent` (`ask_weather_agent`, `ask_astro_agent`, …)
  src/agents/supervisor.rs Supervisor-Anbindung: reicht Ziel, Einstellungen und – nur pro Anfrage, nie gespeichert – die Zugangsdaten für Nextcloud und Postfach an `tools/` (`/agents/supervisor`); Chat-Werkzeug `ask_supervisor`; Vorgaben des Morning Briefings (`BRIEFING_AGENTS`, `BRIEFING_STYLE`)
  src/routes/supervisor.rs Routen `/agents/supervisor` und `/agents/briefing`
  src/agents/ops.rs   OPS (Projektmanager): baut die Momentaufnahme der Projekte samt Planer-Aufgaben (`project_snapshot()`), ruft `tools/` (`/agents/ops`), prüft und führt die vorgeschlagenen Änderungen aus (Aufgabe anlegen und dem Projekt zuordnen, Status ändern); Chat-Werkzeug `ask_ops_agent`
  src/routes/ops.rs   Route `/agents/ops`
  src/price_store.rs   Preis-Beobachtung: Artikel (`price_items`) und Verlauf (`price_history`) in SQLite; `record_check()` schreibt einen Verlaufspunkt je Prüfung und erkennt Ereignisse (`drop`, `target`)
  src/price_watch.rs   Liest Preise über `tools/` (`GET /price`), prüft Artikel (`check_item()`), nimmt Artikel auf (`start_watching()`), meldet Ereignisse über `deliver()` und prüft fällige Artikel (`run_due_prices()`)
  src/agents/price.rs Preis-Agent-Anbindung: gibt die Artikel samt letzten Verlaufspunkten an `tools/` (`/agents/price`), prüft und führt die vorgeschlagenen Änderungen aus (beobachten, Ziel/Intervall/Pause ändern); Chat-Werkzeug `ask_price_agent`
  src/news_store.rs    Nachrichten-Feeds in SQLite (Tabelle `news_feeds`: Name, Adresse, aktiv); beim allerersten Start zwei Vorgaben (Tagesschau, heise), danach gehört die Liste dem Nutzer; `active_feeds()` geht pro Anfrage an den Tools-Dienst
  src/routes/news.rs  Routen `/news/feeds*` (Feeds verwalten, Adresse wird vor dem Speichern im Tools-Dienst geprüft), `/news` und `/news/article` (ohne Modell)
  src/routes/prices.rs Routen `/prices*` (Liste, Suche, Detail mit Verlauf, direkt beobachten, ändern, jetzt prüfen, löschen) und `/agents/price`
  src/briefing.rs     Morgen-Briefing als Aktion einer Aufgabe (ein gemeinsamer Chat, Meldung)
  src/comm.rs         Kommunikation: Kanäle `telegram`, `web`, `app`, Zustellung mit Rückfall (`deliver()`), Meldungsliste in der Tabelle `notifications` (`list_notifications()`, `mark_read()`), Kanalstand (`channel_status()`)
  src/agents/comm.rs  Comm-Agent-Anbindung: gibt Kanalstand und letzte Meldungen an `tools/` (`/agents/comm`) und stellt die vorgeschlagenen Meldungen über `deliver()` zu; Chat-Werkzeug `ask_comm_agent`
  src/routes/comm.rs  Routen `/comm/channels`, `/comm/send`, `/notifications*` und `/agents/comm`
  src/presence.rs     Anwesenheit des Dashboards im Speicher: welcher Browser offen ist und welches Gespräch dort geöffnet ist (Meldung höchstens 90 s alt); `web_open()`, `web_viewing(convId)`
  src/routes/presence.rs Route `POST /presence` (Herzschlag des Dashboards, alle 20 s und bei Tab-/Gesprächswechsel)
  src/chat_notify.rs   Meldung zu fertigen Chat-Antworten (`notify_chat_reply()`, aufgerufen am Ende von `run_job()` in `routes/chat.rs`): Browser offen → Web-Meldung, außer das Gespräch ist dort geöffnet; kein Browser offen → Meldung an die App (Liste und Push), außer die App folgt der Antwort per Stream (Bearer-Token); nie bei Fehler oder Abbruch
  src/push.rs         Push für die Android-App über Firebase Cloud Messaging (HTTP v1, ohne Firebase-SDK): Service-Account-Schlüssel AES-256-GCM verschlüsselt in `settings` (id `push`, Schlüssel `APEX_SECRET_KEY`, gemeinsame Verschlüsselung in `secret_box.rs`), JWT (RS256) → Zugriffstoken → `messages:send` je Gerät; Geräte-Tokens in `push_tokens`, an die Sitzung gebunden
  src/routes/push.rs  Routen `/push*` (Stand, Schlüssel speichern/entfernen, Test, Geräte an-/abmelden)
  src/routes/chat.rs  Chat-Jobs: starten, Stream, Stopp – laufen im Core weiter
  src/routes/ollama.rs Modellstatus und Modellliste für das Dashboard
  src/routes/tts.rs   Sprachausgabe über Voicebox (Qwen3-TTS, OpenAI-kompatibel): `/tts/status`, `/tts/speak`, `/tts/stats`; Adresse, Stimme und Sprache aus `settings.voiceboxHost`, `voiceboxPort`, `voiceboxVoice`, `voiceboxLanguage`; schreibt den Text vor dem Sprechen für alle Clients um (`spoken()`: „21.5 °C“ → „21,5 Grad Celsius“); misst Erzeugungszeit, Audiolänge und Echtzeitfaktor (letzte 20 Läufe nur im Speicher)
  src/openai_tts.rs    OpenAI-kompatible Sprachausgabe (z. B. Phonon): Adresse/Modell/Stimme aus `settings.openaiTtsUrl`, `openaiTtsModel`, `openaiTtsVoice`; API-Schlüssel verschlüsselt in `settings` (id `openaiTts`), an die Adresse gebunden; aktiver Anbieter in `settings.ttsProvider` (`voicebox` = Vorgabe, `openai`)
  src/routes/stt.rs   Spracherkennung `POST /stt/transcribe` über Voicebox oder OpenAI-kompatibel (`settings.sttProvider`: `browser` = Vorgabe, `voicebox`, `openai`; `openaiSttUrl`, `openaiSttModel`, Schlüssel verschlüsselt in id `openaiStt`); Audio wird nicht gespeichert
  src/routes/sky.rs   Routen `/aurora`, `/astronomy`, `/astronomy/moon` (Mondabstände) und `/launches`, reichen an `tools/` durch
  src/routes/         ein Router je Resource (messages.rs, memories.rs, weather.rs mit Wetter/Warnungen/Geocoding, sky.rs …), eingehängt in `routes/mod.rs`
  src/main.rs         Start, Router, Hintergrundläufe, /healthz. Läuft auf einem Thread; Anfragen werden auch nach einem Verbindungsabbruch zu Ende bearbeitet (außer `/tts/speak`)
  Dockerfile          Multi-Stage-Build → statisches Programm auf Alpine
tools/                Python + FastAPI: interner Dienst für Werkzeuge (Wetter/Warnungen über DWD, Geocoding über Nominatim, Bevölkerungsschutz-Warnungen über NINA/BBK)
  app/main.py         FastAPI-App, Endpunkte (/healthz, /weather, /geocode, /warnings)
  app/weather.py      Bright-Sky-Client, übersetzt DWD-Icon in einen deutschen Kurztext; `fetch_forecast()` liefert aktuell, Stunden und Tageswerte (`GET /weather/forecast?lat=&lon=&days=&tz=`, bis 7 Tage)
  app/alerts.py        Bright-Sky-Client für DWD-Wetterwarnungen (/alerts)
  app/bund_warnings.py NINA/BBK-Client für MoWaS/KATWARN/BIWAPP/Hochwasser-Warnungen
  app/geocoding.py    Geocoding: Nominatim-Client (OpenStreetMap) und Photon-Client; `geocode_with(query, provider, base_url)` wählt den Anbieter. Adresse → {displayName, lat, lon}, Koordinaten → Regionalschlüssel
  app/stocks.py       Aktienkurse über Stooq-CSV (kein Key), Rückfall Yahoo Finance; `fetch_history()` liefert Tagesschlusskurse (ca. 1 Jahr, Yahoo, Rückfall Stooq) und `build_card_item()` baut daraus den Eintrag der Aktienkarte; Firmennamen aus `ALIASES` (z. B. Anthropic → ANT) werden vorab übersetzt; `GET /stocks?symbol=` (US ohne Zusatz = .us, deutsche Werte z. B. SAP.DE)
  app/planner.py      Aufgabenplaner: Aufgaben als YAML unter `APEX_TASKS_DIR` (eine Datei je Aufgabe), Prüfung der Abläufe, Sortierung, Herkunft `manual`/`agent`; Routen unter `/planner/*`
  app/caldav_client.py Nextcloud über CalDAV (caldav/icalendar): Termine (VEVENT) und Aufgaben (VTODO) lesen, anlegen, erledigen; Zeiten in UTC
  app/notes_client.py Nextcloud Notizen über die Notes-API v1 (`/index.php/apps/notes/api/v1`): suchen, lesen, anlegen, am Ende ergänzen (mit `If-Match`); kein Löschen, kein Überschreiben
  app/calendar_agent.py Agent für Termine, Aufgaben und Notizen (Python): Werkzeuge `list_events`, `create_event`, `list_tasks`, `create_task`, `complete_task`, `search_notes`, `read_note`, `create_note`, `append_to_note`; höchstens 5 Schreibvorgänge je Auftrag; `POST /agents/calendar` mit `{query, ollama_url, model, timezone, cfg}`
  app/routing.py      Routenplanung über OSRM (Standard öffentlicher Demo-Server, nur driving) oder Valhalla (`provider=valhalla`, Kostenmodelle auto/bicycle/pedestrian); `GET /route?from_lat=&from_lon=&to_lat=&to_lon=&provider=&routing_url=&profile=` → `{distanceKm, durationMin, profile, provider}`, 404 ohne Route
  app/route_agent.py  Routen-Agent (Python): Ollama-Schleife mit Werkzeug `get_route` (Geocoder + Routing-Anbieter aus `Services`); `POST /agents/route` mit `{query, ollama_url, model, timezone, routing_provider?, routing_url?, geocoder_provider?, geocoder_url?, profile?, origin_lat?, origin_lon?}` (Standort optional, nur für diese Anfrage) → `{answer, model}`
  app/astronomy.py    Astronomie offline mit `ephem`: Mondphase, Sonne und Dunkelheit, Planeten, Milchstraße, Meteorströme (feste Maxima ± 1 Tag); `GET /astronomy?lat=&lon=`; dazu Mondabstände: `moon_distance()` (Entfernung Erde–Mond, Perigäum/Apogäum, Supermond), `moon_phases()` und `moon_separations()` (Winkelabstand des Mondes zu Planeten, hellen Sternen und Sonne, nächste größte Annäherung, am Standort gerechnet); `GET /astronomy/moon?lat=&lon=&target=&days=`
  app/astrology.py    Astrologie offline mit `ephem`: Planetenstände im tropischen Tierkreis (Zeichen, Grad, rückläufig), Aspekte (Konjunktion, Sextil, Quadrat, Trigon, Opposition), Aszendent für einen Ort, Mondzeichen mit nächstem Wechsel; nur Positionen, keine Deutung
  app/launches.py     Raketenstarts über Launch Library 2 (kein Key, ca. 15 Abfragen/Stunde, deshalb 20 Minuten Zwischenspeicher); `GET /launches?limit=`
  app/warnings.py     DWD- und NINA/BBK-Warnungen zusammengeführt (für `GET /warnings` und den Warnungs-Agenten)
  app/agent_loop.py   gemeinsame Ollama-Agentenschleife der Fachagenten (Werkzeugrunden bis 4)
  app/specialists.py  Fachagenten in Python: Wetter (`get_weather`), Astronomie & Weltraum (`get_sky`, `get_moon_distance`, `get_moon_phases`, `get_moon_separation`, `get_astrology`, `check_aurora`, `get_launches`, dazu `get_weather` für die Bewölkung), Warnungen, Aktien, Nachrichten; `POST /agents/{weather,astro,warnings,stocks,news}` mit Ollama-Adresse, Modell, Zeitzone, Standort und Schaltern der Himmelsquellen vom Core
  app/supervisor.py   Supervisor (Python): startet Fachagenten und Datenquellen selbstständig, unabhängige gleichzeitig, und fasst die Ergebnisse zusammen; Arbeiter `weather`, `astro`, `warnings`, `stocks`, `news` (Fachagenten) sowie `calendar`, `planner`, `projects`, `mail` (reine Datenquellen ohne Modell); `POST /agents/supervisor`, siehe „Supervisor“
  app/ops_agent.py    OPS (Python): Projektmanager auf einer Momentaufnahme der Projekte vom Core; Kennzahlen (Fortschritt, überfällig, Tage ohne Änderung, „stockt“ ab 14 Tagen) rechnet das Modul, nicht das Modell; Änderungen nur als Vorschläge (`actions`); `digest()` liefert dem Supervisor nur Auffälliges; `POST /agents/ops`
  app/price.py        Preise im Web: `fetch_offer(url)` liest den Preis einer Produktseite (SSRF-Schutz: nur öffentliche Ziele, auch nach Weiterleitungen), `search_offers()` sucht über Vane und liest jede Trefferseite; `GET /price?url=` und `POST /price/search`, speichert nichts
  app/price_extract.py Preis aus HTML lesen (schema.org JSON-LD, dann Meta-/Microdata-Tags; kein Raten, ohne strukturierten Preis ein Fehler); `parse_price()` versteht „1.299,00“ und „1,299.00“
  app/price_agent.py  Preis-Agent (Python): Werkzeuge `search_prices`, `fetch_price`, `list_watched`, `get_price_history`, `watch_article`, `update_watch` auf einer Momentaufnahme vom Core; Änderungen nur als Vorschläge (`actions`, höchstens 5), **löschen kann er nichts**; `POST /agents/price`
  app/comm_agent.py   Comm (Python): Kommunikations-Agent auf Kanalstand und letzten Meldungen vom Core; Zustellaufträge nur als Vorschläge (`actions`, höchstens 3); `POST /agents/comm`
  app/aurora.py       Nordlicht-Lage über NOAA SWPC (kein Key): aktueller Kp (`planetary_k_index_1m`), Kp-Vorhersage 3 Tage, Sonnenwind Bz/Geschwindigkeit als Echtzeit-Frühwarnung und das Ovation-Modell (`ovation_aurora_latest`, 5 Minuten zwischengespeichert) als Wahrscheinlichkeit am Standort (beides best effort); dazu der Kp-Wert für den Standort aus der geomagnetischen Breite (Faustregel); `GET /aurora?min_kp=&lat=&lon=` → `ovation`, `visibility`, `alert`, `reasons`
  app/news.py         RSS-/Atom-Feeds und Artikel im Volltext. Die Feeds kommen pro Anfrage vom Core (`news_feeds` `[{name, url}]`, Einstellungen → Nachrichten); nur ohne Angabe gilt `APEX_NEWS_FEEDS` (kommagetrennt) bzw. die Vorgabe in der Datei. `fetch_news()` (Feeds parallel, kaputte werden übersprungen), `fetch_article()` (Volltext aus `content:encoded` des Feeds, sonst Seite laden und Haupttext herausziehen; Abruf über `price.fetch_page`, also nur öffentliche Ziele), `check_feed()`; Routen `POST /news`, `POST /news/article`, `POST /news/check`
  app/mail_client.py  Postfach per IMAP, nur lesend (SELECT readonly, BODY.PEEK): Ordner, neueste Nachrichten, Klartext (gekürzt); `POST /mail/verify`, `/mail/messages`, `/mail/message`
  Dockerfile          python:3.12-slim, kein öffentlicher Port nötig (nur core spricht ihn an)
docker-compose.yml    Startet den Stack (Dashboard + Core + Tools); Werte aus .env. Ollama ist kein Teil davon.
apex                   CLI (Python-Stdlib, ausführbar): Compose-Wrapper + Tools + Terminal-Chat, siehe unten
.github/workflows/    CI: baut die Docker-Images auf manuellen Start und veröffentlicht sie nach GHCR
```

## Befehle

```bash
cd dashboard
npm ci            # Abhängigkeiten
npm run dev       # Dev-Server auf :5173, /api → $APEX_API_URL
npm run build     # Typecheck + Produktions-Build nach dist/
docker build -t apex-dashboard dashboard
docker run -p 8080:80 -e APEX_API_URL=http://host:8080 apex-dashboard

cd core
cargo run                 # Dev-Server auf :8080, Daten in ./data/apex.db
cargo test                # Tests
cargo clippy && cargo fmt # Hinweise und Formatierung
cargo build --release     # Programm nach target/release/apex-core
docker build -t apex-core core

cd tools
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8081   # Dev-Server auf :8081
docker build -t apex-tools tools

docker compose up -d --build   # ganzer Stack, lokal gebaut
```

Vor jedem Commit muss je nach Änderung ohne Fehler durchlaufen: in `dashboard/` `npm run build`, in `core/` `cargo test` und
`cargo clippy` (dazu `cargo fmt`), in `tools/` mindestens `python -m py_compile app/*.py`.

## API-Vertrag (Core → Dashboard)

Bereits implementiert (SQLite, siehe `core/src/db.rs`):

| Methode | Pfad                            | Antwort                              |
|---------|----------------------------------|---------------------------------------|
| POST    | `/conversations`                 | `{title?, projectId?}` → `Conversation` (`projectId` ordnet den Chat einem Projekt zu) |
| GET     | `/conversations`                 | `Conversation[]`                       |
| PATCH   | `/conversations/:id`             | `{title}` → `Conversation`             |
| DELETE  | `/conversations/:id`             | `204` (Nachrichten per Cascade mitgelöscht) |
| GET     | `/conversations/:id/messages`    | `Message[]`                            |
| POST    | `/conversations/:id/messages`    | `{role, content, model?}` → `Message`  |
| GET     | `/memories`                      | `Memory[]` (optional `?q=suchbegriff`: beste Treffer der Gedächtnissuche zuerst, danach Teilstring-Treffer) |
| POST    | `/memories`                      | `{title, content, tags?}` → `Memory`   |
| PATCH   | `/memories/:id`                  | `{title?, content?, tags?}` → `Memory` |
| DELETE  | `/memories/:id`                  | `204`                                  |
| POST    | `/memories/embedding/test`       | prüft Embedding-Modell und -Adresse aus den Einstellungen → `{ok, model, dim}`; 400 ohne Modell oder Adresse, 502 wenn der Ollama nicht antwortet oder das Modell fehlt |
| GET     | `/nextcloud`                     | `{configured, url, username}` – ohne Passwort |
| POST    | `/nextcloud`                     | `{url, username, password}` → Status + `calendars`; prüft die Zugangsdaten bei Nextcloud, speichert nur bei Erfolg; 400 bei Eingabefehlern, 502 sonst |
| POST    | `/nextcloud/test`                | prüft die gespeicherten Zugangsdaten → `{ok, calendars}`; 502 bei Fehler |
| GET     | `/nextcloud/calendars`           | alle Kalender (`events`) und Aufgabenlisten (`tasks`) des Kontos: `{events, tasks}` mit `{id, name, read, write}`; 400 ohne Verbindung, 502 bei Fehler |
| PUT     | `/nextcloud/access`              | `{kind: events\|tasks, id, read, write}` → Freigabe; beides `false` nimmt sie zurück; 400 bei ungültiger Eingabe |
| DELETE  | `/nextcloud`                     | `204`; entfernt die Zugangsdaten |
| GET     | `/profile`                       | `ProfileDoc` `{exists, content, updatedAt}` (Wissen über mich) |
| POST    | `/profile/assist`                | `{message, history?}` → `{reply, content}`; `content` ist ein Vorschlag (oder `null`), gespeichert wird erst per PUT; 502 bei Modellfehler |
| PUT     | `/profile`                       | `{content}` → `ProfileDoc`; leerer Text entfernt die Datei; 400 bei Nicht-Text oder mehr als 20 000 Zeichen |
| GET     | `/weather?lat=&lon=`             | `Weather` (Core reicht an `tools/` durch) |
| GET     | `/salutations?kind=&style=&timezone=&name=` | `Salutation` (zufällige Begrüßung oder Verabschiedung zur Tageszeit, ohne Modell); `kind` `greeting` (Standard) oder `farewell`, `style` `time` (Standard) oder `normal`, `timezone` Standard aus den Einstellungen, `name` optional (Standard: Anzeigename des Kontos); 400 bei ungültigen Angaben |
| GET     | `/geocode?q=`                    | `GeocodeResult` (Core reicht an `tools/` durch, 404 wenn nichts gefunden) |
| GET     | `/warnings?lat=&lon=`            | `Warnings` (`{dwd, bund}`, Core reicht an `tools/` durch) |
| GET     | `/aurora`                        | `Aurora` (Nordlicht-Lage von NOAA SWPC: `kpNow`, `forecast`, `peak`, `solarWind`, `ovation` (Wahrscheinlichkeit am Heimatstandort und nördlich davon), `visibility` (Kp-Werte für den Heimatstandort: `kpHorizon`, `kpOverhead`), `alert`, `reasons`); Schwelle aus `settings.auroraMinKp` (oder `?minKp=`); Standort aus den Einstellungen; 404 wenn `settings.auroraEnabled` aus, 502 wenn NOAA nicht erreichbar |
| GET     | `/astronomy?lat=&lon=`           | `Astronomy` (Mond, Sonne und Dunkelheit der nächsten 24 h, Planeten, Milchstraße, Meteorströme; offline berechnet); ohne Parameter Heimatstandort aus den Einstellungen; 400 ohne Standort, 404 wenn `settings.astronomyEnabled` aus |
| GET     | `/astronomy/moon?lat=&lon=&target=&days=` | Mondabstände (offline berechnet): `distance` (Entfernung Erde–Mond, Perigäum, Apogäum, Supermond), `phases` (nächste Mondphasen) und `separations` (Winkelabstand zu Planeten, Sternen, Sonne: jetzt und nächste größte Annäherung); `target` ein Ziel (sonst alle Planeten und Sterne), `days` 1 bis 60 (Standard 30); Heimatstandort ohne lat/lon; 400 ohne Standort oder bei unbekanntem Ziel, 404 wenn `settings.astronomyEnabled` aus |
| GET     | `/launches?limit=`               | `Launches` (anstehende Raketenstarts, Launch Library 2, 20 Minuten zwischengespeichert, `stale` bei Ausfall); Anzahl aus `settings.launchesLimit`; 404 wenn `settings.launchesEnabled` aus, 502 ohne erreichbare Quelle |
| GET     | `/assistant`                     | `{name}`: wirksamer Name des Assistenten (leer eingestellt = „Apex“); steht auch vor jedem Push-Titel |
| GET     | `/settings`                      | gespeicherte Einstellungen (freies JSON-Objekt, Form gehört dem Dashboard) |
| PATCH   | `/settings`                      | Teil-Update → gemergtes, gespeichertes Objekt |
| GET     | `/ollama/status`                 | `{configured, reachable, model, available, loaded, loading, phase}` |
| GET     | `/ollama/models`                 | `{version, models}` mit `capabilities`; 502, wenn Ollama nicht erreichbar |
| POST    | `/chat/:id`                      | `{text, model?, tools?, effort?, thinking?, location?}` → 202; `location` (`{lat, lon}`, aktueller Standort) gilt nur für diese Antwort, geht an den Routen-Agenten und wird nicht gespeichert; `model` überschreibt das Einstellungs-Modell, `tools: false` schaltet Werkzeuge ab, `effort` (`low`/`medium`/`high`) und `thinking` (bool) überschreiben Aufwand und Denken nur für diese Nachricht; 400 bei ungültigem `effort`/`thinking`, 409, wenn schon eine Antwort läuft; 400 ohne Modell/Adresse |
| POST    | `/chat/:id/stop`                 | 200; der bisherige Text wird gespeichert |
| GET     | `/chat/:id/stream`               | SSE: `snapshot` (Stand, inkl. `thinking`), dann `phase`, `thinking` (Denk-Text, nur live, nie gespeichert), `token`, `tool`, `notice`, `error`, `done` |
| POST    | `/tools/:name`                   | Werkzeug direkt ausführen, ohne Modell (Argumente als JSON-Body), z. B. `get_weather` oder `research` (`{"query": "…"}`); nur zum Testen |
| GET     | `/agents`                        | `AgentInfo[]`: Status je Agent (`running`/`idle`/`error`), aktuelle Aufgabe und Beginn des Laufs (`task`, `startedAt`, nur bei `running`), letzter Lauf (`lastRun`) |
| GET     | `/activity?limit=&agent=`        | `ActivityEvent[]`, neueste zuerst: letzte Agentenläufe (`agent` = Anzeigename, `tool` = Agent-ID, `detail`, `durationMs`, `ok`, `at`, `model?`, `error?`); Standard 30, höchstens 200 |
| GET     | `/tts/openai/key`                | `{hasKey, keyMissing}` – ohne Schlüssel; `PUT {key}` speichert ihn für die eingestellte Adresse (503 ohne `APEX_SECRET_KEY`), `DELETE` → `204` |
| GET     | `/tts/status`                    | `?provider=voicebox\|openai` (sonst `settings.ttsProvider`); bei `openai` Stimmen aus `<url>/audio/voices`, ohne diese Route leere Liste; sonst `TtsStatus` `{reachable, healthy, modelLoaded, gpu, vramMb, backend, profiles}` (Voicebox-Zustand und Stimmen `{id, name, language}`); 400 ohne Adresse, 502 wenn Voicebox nicht erreichbar |
| POST    | `/tts/speak`                     | `provider?` wie oben; bei `openai` `POST <url>/audio/speech` (Modell aus den Einstellungen, `language` entfällt); bei Voicebox: `{text, voice?, language?}` → Audio (`audio/wav`, über Voicebox `/generate/stream`); `voice` = Profil-ID, sonst `settings.voiceboxVoice`; `language` = Kürzel aus der Voicebox-Liste (zh, en, ja, ko, de, fr, ru, pt, es, it, he, ar, da, el, fi, hi, ms, nl, no, pl, sv, sw, tr), sonst `settings.voiceboxLanguage`, sonst `de`; mit `stream: true` wird das Audio durchgereicht, während es ankommt (ohne Mess-Kopfzeilen); sonst Messung in den Kopfzeilen `X-Tts-Gen-Ms`, `X-Tts-Audio-Ms`, `X-Tts-Rtf`, `X-Tts-Cold`, `X-Tts-Chars`, `X-Tts-Language`; 400 ohne Adresse/Text/Stimme, bei unbekannter Sprache oder bei mehr als 1 000 Zeichen, 502 bei Voicebox-Fehler (die erste Anfrage dauert länger, wenn das Modell geladen werden muss) |
| POST    | `/stt/transcribe`                | Body: Audio (`audio/*`, höchstens 15 MB) → `{text}`; 400 ohne Dienst, Adresse, Modell oder Audio, 502 bei Fehler, 503 solange Voicebox das Modell lädt |
| GET     | `/stt/openai/key`                | wie `/tts/openai/key` (auch `PUT`, `DELETE`) für die Spracherkennung |
| GET     | `/tts/stats`                     | `TtsStats` `{runs, average}`: letzte höchstens 20 Läufe (neueste zuerst, nur im Speicher) und Mittelwert ohne Kaltstarts |
| GET     | `/firecrawl/status`              | `{results}`: Testsuche gegen die Adresse aus den Einstellungen; 400 ohne Adresse, 502 wenn Firecrawl nicht erreichbar ist oder nichts findet (Suchquelle fehlt) |
| GET     | `/firecrawl/key`                 | wie `/tts/openai/key` (auch `PUT`, `DELETE`) für Firecrawl |
| GET     | `/vane/status`                   | `VaneStatus` `{providers, chatModel, embedModel, chat, embed, list}` (`list`: Anbieter mit Chat- und Embedding-Modellen) für die Adresse aus den Einstellungen; 400 ohne Adresse, 502 wenn Vane nicht erreichbar |
| POST    | `/agents/code`                   | Programmier-Agent: `{task, language?}` → `{answer, model}` (Markdown mit Codeblock, wird nicht ausgeführt); 502 bei Fehler |
| POST    | `/agents/research`               | Recherche-Agent: `{query}` → `{answer, sources, model}`; Modell sucht über `research` (Vane), 502 bei Fehler |
| POST    | `/agents/weather`                | Wetter-Agent (Python, `tools/app/specialists.py`): `{query}` → `{answer, model}`; nutzt `get_weather`, `geocode_address`, 502 bei Fehler |
| POST    | `/agents/astro`                  | Astronomie-&-Weltraum-Agent (Python): `{query}` → `{answer, model}`; nutzt `get_sky`, `get_moon_distance`, `get_moon_phases`, `get_moon_separation`, `get_astrology`, `check_aurora`, `get_launches` (abgeschaltete Quellen fehlen), dazu `get_weather` für die Bewölkung; 502 bei Fehler |
| POST    | `/agents/warnings`               | Warnungs-Agent: `{query}` → `{answer, model}`; nutzt `check_warnings` (DWD und MoWaS/NINA getrennt), läuft in Python, 502 bei Fehler |
| POST    | `/agents/stocks`                 | Aktien-Agent: `{query}` → `{answer, model}`; nutzt `get_stock_quote` (Stooq), 502 bei Fehler |
| POST    | `/agents/news`                   | Nachrichten-Agent: `{query}` → `{answer, model}`; nutzt `get_news` (aktive Feeds) und `read_article` (Artikel komplett öffnen), 502 bei Fehler |
| GET     | `/news/feeds`                    | `NewsFeed[]` `{id, name, url, active, createdAt}` (auch ausgeschaltete) |
| POST    | `/news/feeds`                    | `{url, name?}` → `NewsFeed`, 201; die Adresse muss ein lesbarer RSS-/Atom-Feed sein (geprüft vor dem Speichern), ohne Namen gilt der Feed-Titel; 400 bei ungültiger Adresse, 409 bei Duplikat, 502 wenn kein lesbarer Feed |
| PATCH   | `/news/feeds/:id`                | `{name?, url?, active?}` → `NewsFeed`; eine neue Adresse wird wie beim Hinzufügen geprüft (400/409/502), 404 wenn unbekannt |
| DELETE  | `/news/feeds/:id`                | `204`; 404 wenn unbekannt |
| GET     | `/news?query=&limit=`            | `{items}`: neueste Meldungen der aktiven Feeds (`title`, `link`, `summary`, `published`, `source`), ohne Modell; Standard 8, höchstens 20; ohne Feeds leer |
| GET     | `/news/article?url=`             | Artikel komplett: `{url, title, byline, published, text, truncated, source}` (`source` `feed` oder `page`, Text höchstens 12 000 Zeichen); nur öffentliche Ziele; 400 ohne gültige Adresse, 502 wenn nicht lesbar (z. B. Inhalt per JavaScript nachgeladen) |
| POST    | `/agents/calendar`               | Termine-, Aufgaben- und Notizen-Agent (Nextcloud, Python): `{query}` → `{answer, model}`; Termine/Aufgaben über CalDAV, Notizen über die Notizen-App (suchen, lesen, anlegen, am Ende ergänzen); 502 bei Fehler oder ohne verbundene Nextcloud |
| POST    | `/agents/route`                  | Routen-Agent: `{query}` → `{answer, model}`; läuft im Tools-Dienst (`tools/app/route_agent.py`), der Core reicht Ollama-Adresse, Modell, Zeitzone und Routing-Einstellungen mit; 502 bei Fehler |
| POST    | `/agents/supervisor`             | Supervisor: `{goal, agents?}` → `{answer, model, steps, skipped}`; ohne `agents` plant das Modell selbst, mit `agents` laufen genau diese gleichzeitig (Standardauftrag); 400 bei fehlendem Ziel, 502 bei Fehler |
| POST    | `/agents/briefing`               | Morning Briefing: wie `/agents/supervisor` mit festen Arbeitern und fester Gliederung, ohne Eingabe → `{answer, model, steps, skipped}`; nicht verbundene Quellen stehen in `skipped`, mit `{deliver: true}` stellt der Core das Ergebnis über die Kommunikation zu (`delivery`), 502 bei Fehler |
| POST    | `/agents/ops`                    | OPS (Projektmanager): `{question}` → `{answer, model, actions}`; `actions` sind die vom Agenten vorgeschlagenen und vom Core ausgeführten Änderungen (`type`: `add_task`/`set_status`, `ok`, `detail`); 400 ohne Frage, 502 bei Fehler |
| GET     | `/prices`                        | `PriceItem[]` (aktueller, niedrigster, höchster Preis, Zielpreis, Intervall, `active`, `lastError`) |
| GET     | `/prices/search?q=`              | Angebote suchen ohne Modell: Vane liefert Trefferseiten, jede wird auf einen Preis geprüft → `{query, results, pages_checked, pages_without_price}` (nach Preis sortiert); speichert nichts; 502 bei Fehler |
| GET     | `/prices/:id?limit=`             | `PriceItem` mit `history` (`PricePoint[]`, älteste zuerst, Standard 200, höchstens 1000), 404 wenn unbekannt |
| POST    | `/prices`                        | `{url, name?, targetPrice?, intervalHours?}` → `PriceItem`, 201; liest den Preis sofort und schreibt den ersten Verlaufspunkt; 400 bei ungültigen Feldern, 409 bei Duplikat, 502 ohne auswertbaren Preis |
| PATCH   | `/prices/:id`                    | `{name?, targetPrice? (Zahl oder null), intervalHours?, active?}` → `PriceItem`; `active: false` pausiert; ein neues Ziel macht die Meldung wieder scharf |
| POST    | `/prices/:id/check`              | prüft jetzt → `{item, price, previousPrice, events}`; 502 (mit `item`), wenn der Preis nicht lesbar war |
| DELETE  | `/prices/:id`                    | `204`; löscht Artikel samt Verlauf (nur hier, nie durch den Agenten) |
| POST    | `/agents/price`                  | Preis-Agent: `{question}` → `{answer, model, actions}`; `actions` sind die vorgeschlagenen und vom Core ausgeführten Änderungen (`type`: `watch`/`update`, `ok`, `detail`); 400 ohne Frage, 502 bei Fehler |
| POST    | `/agents/comm`                   | Comm (Kommunikation): `{request}` → `{answer, model, delivered}`; `delivered` sind die zugestellten Meldungen (`title`, `channels`, `telegram`, `fallback`, `error`, `push`); 400 ohne Auftrag, 502 bei Fehler |
| GET     | `/comm/channels`                 | Kanalstand `{telegram: {connected, bot}, web: {sessions}, app: {connected, lastSeen}}`; ohne Modell |
| POST    | `/comm/send`                     | Meldung direkt zustellen: `{title, text, priority?, channels?}` (`priority` `low`/`normal`/`high`, `channels` aus `telegram`/`web`/`app`, Vorgabe alle) → 201 mit der Meldung samt `telegram` (`sent`/`failed`/`skipped`) und `fallback`; 400 bei ungültiger Eingabe |
| GET     | `/mcp-servers`                   | `McpServer[]` `{name, url, hasToken, allowWrite}` – ohne Token |
| POST    | `/mcp-servers`                   | `{name, url, token?, allowWrite?}` → `McpServer`, 201; 400 bei ungültiger Eingabe, 409 bei vergebenem Namen |
| PATCH   | `/mcp-servers/:name`             | `{url?, token?, allowWrite?}` → `McpServer`; leerer `token` entfernt ihn; 400 u. a. bei neuer Adresse ohne Token, 404 |
| DELETE  | `/mcp-servers/:name`             | `204`; 404 wenn unbekannt |
| POST    | `/mcp-servers/:name/test`        | `{tools: McpTool[]}` `{name, description, readOnly, offered}`; 404 wenn unbekannt, 502 wenn nicht erreichbar |
| GET     | `/notifications?channel=&unread=&limit=` | `{items, unread}`, neueste zuerst; `channel=web` oder `app` zeigt nur dafür bestimmte Meldungen (Standard 30, höchstens 100); 400 bei ungültigem `channel` |
| POST    | `/notifications/:id/read`        | `204`; markiert eine Meldung als gelesen |
| POST    | `/presence`                      | `{clientId, conversationId?, gone?}` → `204`; das Dashboard meldet, dass es offen ist und welches Gespräch geöffnet ist (leer = keins); `gone: true` meldet den Browser ab; 400 bei ungültiger `clientId` |
| GET     | `/push`                          | `PushStatus` `{configured, keyMissing, projectId, clientEmail, devices}` – ohne Schlüssel |
| POST    | `/push`                          | `{serviceAccount}` (Inhalt der Firebase-Schlüsseldatei, Text oder Objekt) → `PushStatus`; Google muss den Schlüssel annehmen, erst dann wird er gespeichert; 400 bei ungültiger Eingabe, 503 ohne `APEX_SECRET_KEY`, 502 wenn Google ablehnt oder nicht erreichbar ist |
| POST    | `/push/test`                     | Testnachricht an alle Geräte → `{sent, failed, skipped, error}`; 400 ohne Schlüssel oder Gerät, 502 wenn nichts zugestellt wurde |
| DELETE  | `/push`                          | `204`; entfernt den Schlüssel (Geräte bleiben angemeldet) |
| POST    | `/push/devices`                  | `{token}` (Firebase-Token der App) → `204`; das Gerät hängt an der aktuellen Sitzung (Bearer-Token), 400 bei ungültigem Token |
| DELETE  | `/push/devices/:token`           | `204`; meldet das Gerät ab (Token URL-kodiert im Pfad) |
| POST    | `/notifications/read-all`        | `{updated}`; markiert alle als gelesen |
| GET     | `/system`                        | `SystemInfo`: CPU/RAM in % (aus `/proc` des Hosts, CPU im Hintergrund alle 5 s gemessen), `gpu` (`nvidia-smi`, sonst `null`), `services` |
| GET     | `/telegram/status`               | `TelegramStatus` `{configured, chatId, botName}` – ohne Token |
| POST    | `/telegram`                      | `{token, chatId}` → `TelegramStatus`; prüft den Token bei Telegram (`getMe`), 400 bei ungültiger Eingabe, 502 wenn Telegram scheitert |
| POST    | `/telegram/test`                 | Testnachricht an den gespeicherten Chat → `{ok}`; 400/502 wie oben |
| DELETE  | `/telegram`                      | `204`; entfernt Token und Chat-ID |
| GET     | `/agenda?list=`                  | `{configured, events, tasks, eventsError?, tasksError?}` (mit `list` = Kennung einer Nextcloud-Aufgabenliste kommen die Aufgaben nur aus dieser Liste; nicht freigegeben → `tasksError`; ohne `list` fehlen die Listen aus `settings.agendaHidden`): heutige Termine (`AgendaEvent`: `uid`, `title`, `start`, `end`, `allDay`, `location`, `calendar`) und offene Aufgaben (`AgendaTask`: `uid`, `title`, `due`, `dueText`, `done`, `calendar`) aus den zum Lesen freigegebenen Nextcloud-Kalendern bzw. Aufgabenlisten; beides getrennt gelesen, ein Fehler (z. B. keine Freigabe) steht im jeweiligen `…Error`, das andere kommt trotzdem; ohne Verbindung `configured: false` und leer |
| POST    | `/agenda/tasks/:uid/complete`    | `204`; erledigt eine Nextcloud-Aufgabe (nur Listen mit Schreibfreigabe); 400 ohne Verbindung, 502 mit Grund |
| DELETE  | `/agenda/tasks/:uid`             | `204`; löscht eine Nextcloud-Aufgabe (nur Listen mit Schreibfreigabe); 400 ohne Verbindung, 502 mit Grund |
| GET     | `/tasks`                         | `Task[]`; offene zuerst, dann nach Fälligkeit |
| POST    | `/tasks`                         | `{title, details?, due?, flow?, repeat?, action?}` (`repeat` Wiederholung, `action` `remind`/`briefing`, beide brauchen `due`; `details` Freitext, höchstens 5 000 Zeichen; `due` ISO-Zeitpunkt oder `null`; `flow` = `{nodes, edges}`, Standard leer) → `Task`, 400 ohne Titel, bei ungültigem Datum oder ungültigem Ablauf |
| PATCH   | `/tasks/:id`                     | `{title?, details?, due?, done?, flow?, repeat?, action?}` → `Task` (ein neuer Termin setzt die Meldemarkierung zurück), 404 wenn unbekannt, 400 bei ungültigem Ablauf |
| DELETE  | `/tasks/:id`                     | `204`                                  |
| GET     | `/tasks/running`                 | `TaskRun[]` `{id, title, startedAt}`: gerade laufende Briefings und geplante Aufträge (nur im Speicher) |
| GET     | `/scheduled-messages`            | `ScheduledMessage[]` `{id, conversationId, text, due, kind}` (`kind` `text`/`task`): noch nicht gesendete Nachrichten und noch nicht ausgeführte Aufträge aus dem Chat, früheste zuerst |
| DELETE  | `/scheduled-messages/:id`        | `204`; verwirft eine geplante Nachricht, 404 wenn unbekannt oder schon gesendet |
| GET     | `/projects`                      | `Project[]` mit `progress` (aus den Aufgaben berechnet) |
| POST    | `/projects`                      | `{name, description?, status?}` → `Project`, 201; 400 bei ungültigen Feldern |
| GET     | `/projects/:id`                  | `Project` mit `description` und `tasks`, 404 wenn unbekannt |
| PATCH   | `/projects/:id`                  | `{name?, description?, status?}` → `Project` |
| DELETE  | `/projects/:id`                  | `204`; löscht die Verknüpfungen und die YAML-Datei, nicht die Aufgaben |
| POST    | `/projects/:id/tasks/:taskId`    | Aufgabe mit dem Projekt verknüpfen → `Project`; 404 wenn die Aufgabe fehlt |
| DELETE  | `/projects/:id/tasks/:taskId`    | Verknüpfung lösen → `Project` |
| GET     | `/mail`                          | `MailStatus` `{configured, keyMissing, host, port, ssl, username}` – ohne Passwort |
| POST    | `/mail`                          | `{host, port, ssl, username, password}` → `MailStatus` + `folders`; prüft am Server, speichert nur bei Erfolg; 400 bei Eingabe, 503 ohne `APEX_SECRET_KEY`, 502 sonst |
| POST    | `/mail/test`                     | prüft die gespeicherten Zugangsdaten → `{ok, folders}`; 400 ohne Verbindung, 502 bei Fehler |
| DELETE  | `/mail`                          | `204`; entfernt die Zugangsdaten |
| GET     | `/mail/messages?folder=&limit=`  | `MailSummary[]` (neueste zuerst; Standard INBOX, Limit 20, max. 50); 400 ohne Verbindung, 502 sonst |
| GET     | `/mail/messages/:uid?folder=`    | `MailMessage` mit Klartext (max. 8 000 Zeichen); Nachricht bleibt ungelesen |
| GET     | `/auth/status`                   | `{configured, authenticated, username}` – ohne Anmeldung abrufbar |
| POST    | `/auth/setup`                    | `{username, password, client?}` → 201; nur solange noch kein Konto existiert, sonst 409 |
| POST    | `/auth/login`                    | `{username, password, client?}` → `{username, expiresAt, token?}`; `client: "app"` liefert den Token im Body, sonst Cookie; 401 bei falschen Daten, 429 nach 10 Fehlversuchen in 15 Minuten |
| POST    | `/auth/logout`                   | `204`; beendet die aktuelle Sitzung und löscht das Cookie |
| GET     | `/auth/account`                  | `{username, email, displayName, sessions}` (geschützt); `sessions`: angemeldete Geräte (`id`, `client`, `createdAt`, `lastUsed`, `expiresAt`, `current`), ohne Token-Hashes |
| POST    | `/auth/password`                 | `{currentPassword, newPassword}` → `204`; ändert das Passwort und meldet alle anderen Geräte ab (die aktuelle Sitzung bleibt); 401 bei falschem aktuellem Passwort, 400 bei ungültigen Eingaben, 429 wie bei Login |
| POST    | `/auth/display-name`             | `{displayName}` → `{username, email, displayName}`; setzt den Anzeigenamen des Kontos (Anzeige in der App und in Begrüßungen, nicht der Anmeldename); leer entfernt ihn; 400 bei zu langem Namen |
| DELETE  | `/auth/sessions/:id`             | `204`; meldet ein Gerät ab; 404 wenn unbekannt; die aktuelle Sitzung meldet ab und löscht das Cookie |

Alle Routen des Dashboards sind implementiert; ohne erreichbaren Core zeigt es Demo-Daten (`dashboard/src/lib/mock.ts`).

Aufgaben-Ablauf (`flow`): `{nodes: [{id, type, x, y, config}], edges: [{s, t, h}]}`, `h` = `default` oder `true`/`false` (Ja/Nein bei Bedingungen). Der Core prüft Ids, Verbindungen und Größe (max. 50 Bausteine, 100 Verbindungen) und lehnt Ungültiges mit 400 ab. Ausgeführt wird bisher nur das Briefing (siehe „Morgen-Briefing“).

Typen stehen in `dashboard/src/lib/types.ts` (Dashboard-Seite); im Core stehen die Felder bei der jeweiligen Route bzw. am Speicher
(`price_store.rs`, `comm.rs` …). Änderungen am Vertrag immer an beiden Seiten.

## Anmeldung

- Ein Konto für die ganze Instanz (Benutzername + Passwort). Das Passwort wird mit scrypt gehasht, Zeile `auth` in `settings`. Sitzungs-Token werden nur als SHA-256 gespeichert, Zeile `authSessions`, 30 Tage gültig. Jede authentifizierte Anfrage verlängert die Sitzung auf 30 Tage ab jetzt (höchstens alle 5 Minuten geschrieben); das Dashboard-Cookie wird dabei mit neuem `Max-Age` gesetzt.
- Ersteinrichtung über `POST /auth/setup`. Solange kein Konto existiert, sind alle Routen außer `/auth/*` und `/healthz` gesperrt. Die Einrichtung sollte direkt nach dem Start erfolgen.
- Dashboard: Cookie `apex_session` (HttpOnly, SameSite=Strict). Wird die Sitzung ungültig, zeigt das Dashboard das Anmeldefenster (Ereignis `apex:auth-required`).
- Android-App: `POST /auth/login` mit `client: "app"`, den Token danach in jedem Request als `Authorization: Bearer <token>` senden. Chat läuft über dieselben Routen wie im Dashboard (`/conversations`, `/conversations/:id/messages`, `/chat/:id`, `/chat/:id/stream`, `/chat/:id/stop`).
- CLI `apex`: Token in `APEX_TOKEN` setzen, dann sendet der Terminal-Chat den Header mit.

## Datenbank

Der Core speichert in **einer SQLite-Datei** (`rusqlite`, SQLite ist eingebaut; Pfad über `APEX_DB_PATH`, Standard
`./data/apex.db`). Für ein selbst gehostetes Agentic OS passt das gut: eine Datei statt eigenem DB-Server, die sich
sichern und inspizieren lässt; strukturierte SQL-Abfragen statt proprietärer Agenten-Formate; genug Durchsatz für
einen Haushalt/Homelab (WAL-Modus erlaubt parallele Leser); die Gedächtnissuche (FTS5-Index und Embeddings) liegt
schon in derselben Datei, `sqlite-vec` ließe sich später neben `memory/vector.rs` setzen. Schema und Begründung stehen in `core/src/db.rs`.

Persistenz über Container-Neustarts/-Updates hinweg ist bewusst eingebaut, nicht nachträglich zu prüfen:
- `apex-core` mountet in `docker-compose.yml` das benannte Volume `apex-data:/data` (Dockerfile legt zusätzlich
  `VOLUME ["/data"]` fest) – `docker compose up -d --build`, ein Image-Update oder `restart` lassen die SQLite-Datei
  unangetastet; nur ein `docker compose down -v` (mit `-v`/`--volumes`) löscht sie. Neue persistente Core-Daten
  gehören also unter `/data`, nie ins Container-Dateisystem daneben.
- Dashboard-Einstellungen (Ollama-Adresse, Modell, Standort, Vane-Adresse, System-Prompt) liegen seit `GET`/`PATCH /settings`
  ebenfalls in dieser SQLite-Datei (Tabelle `settings`, eine Zeile mit `id='app'` und dem Einstellungs-Objekt als
  JSON in `data`) statt im Browser – bewusst so, damit sie einen anderen Browser, ein anderes Gerät oder ein
  geleertes Profil überleben. `dashboard/src/lib/settings.ts` lädt sie beim Start per `GET /settings` nach
  (`hydrate()`) und schreibt Änderungen per `PATCH /settings` zurück; ohne erreichbaren Core bleibt es bei den
  Vorgabewerten, nur für die laufende Sitzung im Speicher (kein Fehler, kein Blockieren der Oberfläche).
- Aufgaben liegen nicht in SQLite, sondern als eine YAML-Datei je Aufgabe unter `data/tasks/<ID>.yml`. Geschrieben und geprüft wird im Python-Dienst `tools/app/planner.py` (Ordner `APEX_TASKS_DIR`, im Container `/data/tasks`, in `docker-compose.yml` auf `./data/tasks` gemountet). Der Core leitet nur weiter. Beim Start übergibt der Core Altbestände aus der früheren Tabelle `tasks` einmalig an `POST /planner/tasks/import` und entfernt sie danach dort (`routes/tasks.rs`).
  Fällige Aufgaben meldet `core/src/scheduler.rs` (Start nach 20 s, danach jede Minute) einmal über Comm: immer an Browser und Smartphone, zusätzlich über Telegram, wenn `settings.taskNotify` (`telegram` = Vorgabe, `web`, `both`) nicht `web` ist und der Bot verbunden ist. Die Aufgabenansicht markiert überfällige Aufgaben weiterhin.
  Aufgaben tragen eine Herkunft: `manual` (Dashboard) oder `agent` (vom Chat-Modell über das Werkzeug `create_planner_task` angelegt; der Core setzt die Herkunft fest).
- Die Gedächtnissuche braucht nur die optionalen Einstellungen `settings.embedModel` und `settings.embedUrl` (Einstellungen → Modelle, mit „Verbindung testen“).
- Telegram-Zugangsdaten (Bot-Token, Chat-ID) liegen in einer eigenen Zeile `telegram` derselben Tabelle `settings`
  (`core/src/telegram.rs`). `GET /settings` liest nur die Zeile `app`, der Token geht also nie an den Browser.
- Ob der Core erreichbar ist, prüft das Dashboard über `api.healthz()` (`GET /healthz` alle 10 s, in `App.tsx`).
  Ist er nicht erreichbar, erscheint oben rechts der Hinweis „Core offline“ (`.core-offline`). Nicht `isDemo()`
  dafür verwenden: Die noch nicht implementierten Routen (`/activity`, …) liefern immer 404.

Chat-Nachrichten (Nutzer, Apex, Fehler) legt der Core selbst ab (`core/src/routes/chat.rs`); das Dashboard schreibt
sie nicht mehr. Die Antwort läuft als Job im Core, auch wenn niemand zusieht. Laufende Jobs liegen nur im Speicher:
ein Neustart des Cores bricht eine laufende Antwort ab, ihr Text geht dann verloren. Der Titel einer Unterhaltung wird
im Core erzeugt, sobald die erste Frage da ist und noch kein Titel gesetzt ist (Ollama, sonst die gekürzte Frage);
umbenennen per `PATCH /conversations/:id`. Unter `/chat` listet eine Seitenleiste alle Unterhaltungen
(`GET /conversations`), löschen per `DELETE /conversations/:id`. Das Dashboard merkt sich nur die aktive Unterhaltung
(`apex.conversationId` im localStorage) und hängt sich per Stream an sie an (`src/lib/useChat.ts`). Ein Seitenwechsel
ändert an der laufenden Antwort nichts; beim nächsten Öffnen zeigt der Stream den bisherigen Stand. `/neu` bricht eine
laufende Antwort nicht mehr ab – sie läuft im Core weiter. Abgebrochen wird nur per Stop-Knopf
(`POST /chat/:id/stop`).

Erinnerungen („Wissen“-Ansicht) werden vollständig im Core verwaltet (anlegen, auflisten, ändern, löschen) und liegen als
eine YAML-Datei je Eintrag unter `data/memory/<ID>.yml` (`core/src/memory_store.rs`, Bind-Mount `./data/memory`). Altbestände
aus der früheren Tabelle `memories` werden beim Start einmalig übernommen (`routes/memories.rs`). Ohne Core nur für die
laufende Sitzung im Speicher.

Postfach-Zugangsdaten (Server, Port, Benutzer, Passwort) liegen in der Zeile `mail` der Tabelle `settings`, AES-256-GCM verschlüsselt (`core/src/mail.rs`). Der Schlüssel kommt aus `APEX_SECRET_KEY` (in `.env`, von `docker-compose.yml` an den Core weitergereicht), nie aus der Datenbank. Ohne Schlüssel wird nichts gespeichert. Geht der Schlüssel verloren, sind die gespeicherten Zugangsdaten unbrauchbar und müssen neu eingegeben werden. Der Python-Dienst speichert nichts; er bekommt die Zugangsdaten pro Anfrage.

Push-Schlüssel (Firebase-Service-Account-JSON) liegt wie die Postfach-Zugangsdaten verschlüsselt in der Zeile `push` der Tabelle `settings` (`core/src/push.rs`), eingegeben unter „Einstellungen → Push (Android-App)“; ohne `APEX_SECRET_KEY` wird nichts gespeichert. Der Core braucht Internetzugang zu `oauth2.googleapis.com` und `fcm.googleapis.com`. Die App braucht dafür nur die `google-services.json` im Ordner `app/` (siehe Repo `apex-ai`). Geräte-Tokens (`push_tokens`) meldet die App selbst an; Tokens beendeter Sitzungen werden vor dem nächsten Versand entfernt.

Nextcloud-Zugangsdaten (Adresse, Benutzer, App-Passwort) liegen in einer eigenen Zeile `nextcloud` der Tabelle `settings` (`core/src/nextcloud.rs`), wie bei Telegram. `GET /settings` liefert sie nicht aus. Der Agent für Termine, Aufgaben und Notizen (`calendar`, Chat-Werkzeug `ask_calendar_agent`) läuft komplett im Python-Dienst (`tools/app/calendar_agent.py`): Termine und Aufgaben über CalDAV (`caldav_client.py`), Notizen über die REST-API der Nextcloud-App „Notizen“ (`notes_client.py`, braucht keine zusätzlichen Zugangsdaten). Der Core gibt die Zugangsdaten, die Freigaben und die Zeitzone nur mit der jeweiligen Anfrage mit, nichts wird dort gespeichert. **Freigaben:** Apex darf nur Kalender (VEVENT) und Aufgabenlisten (VTODO) verwenden, die der Nutzer in den Nextcloud-Einstellungen ausdrücklich zum Lesen und/oder Schreiben freigegeben hat (`access` in der Zeile `nextcloud`, je Kalender-Kennung = DAV-Pfad; ohne Eintrag ist nichts erlaubt). Erzwungen wird das in `tools/app/caldav_client.py` (`_calendars()`), neue Einträge landen im ersten Kalender mit Schreibfreigabe. Ohne Freigabe meldet der Dienst einen Fehler mit Hinweis. Notizen kann der Agent suchen, lesen, neu anlegen und am Ende ergänzen; Löschen und Überschreiben gibt es nicht. Die internen Routen `POST /caldav/*` bleiben bestehen (`/caldav/verify` prüft die Zugangsdaten). Zeitangaben ohne Zeitzone gelten in der Einstellung `settings.timezone` (IANA-Name, Vorgabe `Europe/Berlin`, Prüfung und Fallback in `core/src/timezone.rs`). Wiederkehrende Termine erscheinen mit jedem Vorkommen im abgefragten Zeitraum.

**Gedächtnissuche** (`core/src/memory/`): Die YAML-Dateien sind die einzige Quelle, die Indizes in SQLite (`memory_fts`, `memory_vectors`) sind nur Ableitungen und werden beim ersten Aufruf nach dem Start neu aufgebaut und bei jeder Änderung abgeglichen (auch bei von Hand geänderten Dateien, Vergleich per Fingerabdruck). `search_memories()` nutzt immer FTS5 (BM25, Titel zählt mehr als Inhalt; jedes Wort als Präfix, Füllwörter werden ignoriert). Ist `settings.embedModel` (ein Embedding-Modell in Ollama) gesetzt, kommt die Bedeutungssuche dazu und beide Ranglisten werden per Reciprocal Rank Fusion gemischt. Fehlende Vektoren werden im Hintergrund nachgezogen, die Suche wartet nicht darauf; ist Ollama nicht erreichbar, bleibt es bei FTS5. Der Chat stellt die zur letzten Nutzernachricht passenden Erinnerungen (bis 8) im Systemprompt nach vorn, danach folgen die neuesten. Neues Backend: eigene Datei mit `store()`, `delete()`, `retrieve()` und `sync()`, in `memory/search.rs` eintragen. Die Embeddings dürfen auf einem anderen Ollama laufen als der Chat (`settings.embedUrl`, leer = das Chat-Ollama); das schont bei knappem VRAM das Chat-Modell, das sonst vom Embedding-Modell verdrängt werden kann.

**Spuren** (`core/src/trace_store.rs`): `begin_run()` in `agent_status.rs` schreibt beim Ende jedes Agentenlaufs eine Zeile in `traces` (Agent, Aufgabe, Modell, Beginn, Dauer, ok/Fehler); es bleiben die letzten 2 000. `GET /activity` liefert sie als „Was geschah“. Ein Fehler beim Schreiben der Spur stört den Lauf nie. Aufgaben-Texte stehen dort im Klartext (auf 300 Zeichen gekürzt), keine Zugangsdaten.

„Wissen über mich“ ist eine Markdown-Datei `data/profile.md` (`core/src/profile_store.rs`, Route `routes/profile.rs`), die in den Einstellungen unter „Wissen“ bearbeitet wird. Ist „Wissen über mich im Chat verwenden“ an (`settings.useProfile`, Vorgabe an), hängt `routes/chat.rs` den Inhalt, auf 6 000 Zeichen gekürzt, an den Systemprompt.

## Tools (Python)

`tools/` ist ein kleiner, bewusst eigenständiger Python-Dienst (FastAPI + httpx, `uvicorn`), für Werkzeuge, die
Agenten später per Function-Calling aufrufen sollen. Aktuell Wetter (`GET /weather?lat=&lon=`, über
[Bright Sky](https://brightsky.dev) – ein offener JSON-Wrapper um DWD-Rohdaten, kein API-Key nötig), Geocoding
(`GET /geocode?q=`, über [Nominatim](https://nominatim.org)/OpenStreetMap, ebenfalls kein API-Key, aber Pflicht-
`User-Agent`) und Warnungen (`GET /warnings?lat=&lon=`, `app/alerts.py` + `app/bund_warnings.py`, siehe unten).
Läuft nur intern im Docker-Netzwerk (`APEX_TOOLS_URL`, Standard `http://apex-tools:8081`); kein öffentlicher Port,
kein CORS nötig, weil nur der Core die Endpunkte anspricht (`core/src/routes/weather.rs`, `sky.rs`), nicht der Browser direkt.

Bewusste Entscheidung, hier Python zu nutzen: Agenten und Werkzeuge brauchen das Python-ML-Ökosystem
(sentence-transformers, LangChain/LlamaIndex & Co.) und sollen sich ohne Neuübersetzen ändern lassen. Der Core in Rust
hält dagegen Daten, Anmeldung, Zustellung und Chat-Stream zusammen. Was perspektivisch ML-Bibliotheken braucht, gehört
hierher, nicht in den Core.

Websuche: `POST /research` (`app/websearch.py`) gibt `answer` und `sources` zurück, über das, was gerade erreichbar ist: zuerst Firecrawl (`app/firecrawl.py`, `settings.firecrawlUrl`, Schlüssel verschlüsselt in id `firecrawl`; die Treffer fasst das Ollama-Modell des Recherche-Agenten zusammen), sonst oder bei Fehler Vane (`app/vane.py`). Im Chat geht die Antwort einer Firecrawl-Recherche, wenn sie der einzige Werkzeugaufruf der Runde ist, unverändert ohne weiteren Modellaufruf hinaus; die Quellen hängt `routes/chat.rs` als Liste darunter. Die Preissuche läuft genauso. Der Core baut die Angaben in `core/src/search.rs` und reicht sie über das Werkzeug `research` durch.

Feste Agenten-Pfade (`/agents/route`, `/agents/calendar`, `/agents/supervisor`, `/agents/ops`, `/agents/price`, `/agents/comm`) müssen in `tools/app/main.py` **vor** `/agents/{agent_id}` stehen, sonst fängt die allgemeine Route sie ab.

Neue Tools: eigene Datei unter `tools/app/`, Route in `tools/app/main.py`, und eine passende Route im Core unter
`core/src/routes/`, die nur durchreicht (Muster wie `weather.rs`) – der Browser spricht `tools/` nie direkt an.

## Warnungen

`GET /warnings?lat=&lon=` liefert `{dwd: WeatherAlert[], bund: BundWarning[]}`, aus zwei unabhängigen Quellen:

- **`dwd`** – amtliche DWD-Wetterwarnungen (Sturm, Starkregen, Frost, Glätte, ...) über Bright Skys
  [`/alerts`](https://brightsky.dev/docs/#get-/alerts) (`app/alerts.py`), direkt per `lat`/`lon`. Felder: `event`,
  `severity` (`minor`/`moderate`/`severe`/`extreme`), `headline`, `description`, `instruction`, `onset`, `expires`.
- **`bund`** – Bevölkerungsschutz-Warnungen (MoWaS, KATWARN, BIWAPP, Hochwasser-Portal LHP) über die offizielle
  NINA/BBK-API (`https://warnung.bund.de/api31/dashboard/<ARS>.json`, `app/bund_warnings.py`). DWD-Einträge daraus
  werden ausgefiltert (kommen granularer schon über `dwd`). Diese API braucht keinen lat/lon, sondern den
  amtlichen Regionalschlüssel (ARS); den liefert `geocoding.regionalschluessel()` per Nominatim-Reverse-Geocoding
  (`extratags=1`, Tag `de:regionalschluessel`) – erst auf Gemeinde-Ebene (`zoom=10`), und falls die getroffene
  OSM-Grenze den Tag dort nicht trägt, als Fallback auf Kreis-Ebene (`zoom=8`). Liefert auch das nichts, bleibt
  `bund` einfach leer, statt die Anfrage scheitern zu lassen (Best-Effort, anders als `dwd`, dessen Fehler einen
  echten 502 auslösen).

Im Dashboard zeigt `components/Clock.tsx` eine Warnzeile nur, wenn `warnings` (aus `App.tsx`, für den
Heimatstandort geladen) tatsächlich Einträge hat – sonst nichts, kein leerer Platzhalter. Im Chat gibt es dafür
das Werkzeug `check_warnings` (siehe unten), in der CLI `./apex warnings <ort>`.

## Supervisor

Der Orchestrator im Chat ruft Fachagenten nur auf ausdrückliche Frage auf, höchstens 4 Runden lang, und läuft nur, wenn der Nutzer etwas schreibt. Für Aufträge über mehrere Quellen gibt es den **Supervisor** (`tools/app/supervisor.py`, Core: `agents/supervisor.rs`):

- **Planen** (`POST /agents/supervisor` ohne `agents`): Das Modell bekommt das Ziel und das Werkzeug `start_agent`, entscheidet selbst, welche Arbeiter es braucht, startet unabhängige gleichzeitig und sieht danach die Ergebnisse. Höchstens 3 Planungsrunden und 8 Arbeiterläufe, danach muss es antworten.
- **Festgelegt** (`agents` gesetzt, z. B. Morning Briefing über `POST /agents/briefing`): Die Arbeiter laufen ohne Planung gleichzeitig mit ihrem Standardauftrag, das Modell fasst nur zusammen. Verlässlicher für kleine lokale Modelle. `stocks` braucht Symbole und wird hier übersprungen.
- **Arbeiter**: Fachagenten (eigene Modellschleife) und Datenquellen ohne Modell: `calendar` (Termine heute bis übermorgen, offene Aufgaben aus Nextcloud), `planner` (offene Aufgaben), `projects` (nur Auffälliges aus aktiven Projekten: überfällig, bald fällig, stockend; Momentaufnahme vom Core), `mail` (ungelesene Nachrichten, **nur Absender, Betreff, Datum**, nie der Text). `calendar` und `mail` stehen nur zur Verfügung, wenn die Zugangsdaten gespeichert sind; sonst steht der Arbeiter in `skipped`.
- **Nachrichten im festen Ablauf** (`tools/app/news_digest.py`): Hat der Arbeiter `news` den Standardauftrag, wählt der Code bis zu fünf Meldungen reihum je Quelle, das Modell schreibt nur die Zusammenfassungen (JSON-Schema), und der Code hängt sie nach Quelle gruppiert, je Meldung ein Absatz, ans Ende der Antwort.
- Der Arbeiter `planner` lässt Briefing-Aufgaben weg.
- Der Supervisor **liest nur**: Er legt nichts an, erledigt nichts und verschickt nichts. Fällt eine Quelle aus oder läuft in die Zeitgrenze (150 s je Arbeiter), wird das im Ergebnis genannt; der Lauf bricht nicht ab.
- Zugangsdaten und „Wissen über mich“ (nur wenn `settings.useProfile` an ist) gehen pro Anfrage vom Core an den Tools-Dienst und werden dort nicht gespeichert; das Modell sieht die Zugangsdaten nie.
- Modell: `settings.agentModels.supervisor`, sonst das Chat-Modell. Im Chat nutzt der Orchestrator ihn über das Werkzeug `ask_supervisor`.

**Morgen-Briefing** (`core/src/briefing.rs`): Kein eigener Zeitplan, sondern eine Planer-Aufgabe mit `action: "briefing"` (meist mit `repeat`). Zum Termin schreibt der Core Text und Wetterkarte in den gemeinsamen Chat „Morgen-Briefing“ (feste Id `briefing`; frühere Einzel-Chats werden beim Start dorthin verschoben) und meldet ihn (ohne Sende-Bausteine an Web und App). Verpasste Läufe holt er bis 2 Stunden später nach. Begrüßung und Verabschiedung setzt der Core zur Tageszeit um den Text (`frame_briefing()`, Wortlisten aus `salutations.rs`, mit Anzeigenamen), nicht das Modell.

Inhalt aus dem Ablauf (`core/src/briefing_flow.rs`): Alle `action.agent`-Bausteine mit Weg zu `action.briefing` sind die Quellen (Reihenfolge oben → unten, `question` leer = Standardauftrag; an `tools/` als `jobs: [{agent, task}]`). `action.briefing.text` ist ein Zusatzwunsch, nachgeschaltete `action.app`, `action.web` und `action.telegram` bestimmen genau die Kanäle (`deliver()` mit `exact`), ohne Sende-Baustein gelten Web und App. Ohne `action.briefing` gilt das Standard-Briefing. Andere Abläufe werden noch nicht ausgeführt.

**Wiederholung** (`tools/app/planner.py`): `repeat` = `{freq: daily|weekly|monthly|yearly, interval: 1–99, days?: 1=Mo…7=So (nur weekly)}`, `null` = einmalig; braucht einen Termin. Nach der Meldung setzt `core/src/scheduler.rs` die Aufgabe per `POST /planner/tasks/:id/advance` `{timezone}` auf den nächsten Termin (gleiche Ortszeit; Monatstag 31 wird in kurzen Monaten gekürzt). `done` beendet die Reihe. Wochentage verschiebt das Dashboard beim Speichern auf den ersten passenden Tag.

## OPS und Comm

Beide Agenten laufen in Python (`tools/`), der Core liefert Daten und führt aus. Sie schreiben nie selbst, sondern schlagen vor (`actions`); der Core prüft und führt aus. Das gilt auch für Aufrufe aus dem Chat (`ask_ops_agent`, `ask_comm_agent`). Beide legen nur auf ausdrücklichen Wunsch etwas an oder verschicken etwas. Modell: `settings.agentModels.ops` und `.comm`, sonst das Chat-Modell.

**OPS (Projektmanager)** (`tools/app/ops_agent.py`, Core: `agents/ops.rs`): Die Projekte liegen im Core, die Aufgaben im Planer. Der Core gibt pro Anfrage eine Momentaufnahme mit (bis 50 Projekte mit Beschreibung und Aufgaben). Der Agent beantwortet Fragen zu Stand, Fortschritt, überfälligen und stockenden Projekten (aktiv, offene Aufgaben, 14 Tage ohne Änderung an Projekt oder Aufgaben) und kann zwei Änderungen vorschlagen: eine Aufgabe in einem Projekt anlegen (Herkunft `agent`, wird dem Projekt zugeordnet, nicht in abgeschlossenen Projekten) und den Status wechseln. Höchstens 5 Änderungen je Auftrag. **Löschen kann er nichts.** Der Supervisor nutzt dieselbe Momentaufnahme als Arbeiter `projects`.

**Comm (Kommunikation)** (`tools/app/comm_agent.py`, Core: `comm.rs`, `agents/comm.rs`): Drei Kanäle.
- `telegram`: Nachricht des Bots (`telegram.rs`). Hohe Priorität bekommt „‼️“ vorangestellt.
- `web`: Meldungsliste in der Web-Oberfläche (Glocke in der Navigation).
- `app`: dieselbe Liste, von der Android-App mit `GET /notifications?channel=app` abgerufen (Bearer-Token wie beim Chat). Ist Push eingerichtet (`push.rs`), geht die Meldung zusätzlich als Push (FCM) aufs Gerät, **nicht bei niedriger Priorität**; `deliver()` wartet auf den Push und gibt das Ergebnis (`push`) zurück; die Liste bleibt maßgeblich. Der Comm-Agent baut seine Bestätigung aus diesem Ergebnis, nicht aus der Modellantwort; ruft das Modell bei „schick/sende“ `send_message` nicht erfolgreich auf, gibt es einen zweiten Versuch, sonst „nichts gesendet“. „Handy/Smartphone“ heißt immer Kanal `app` und nie Priorität `low`. Werkzeugaufrufe stehen im Core-Log (`[comm]`). Ohne Push sieht die App eine Meldung erst beim nächsten Abruf. Als verbunden gilt sie, wenn eine Sitzung mit `client: "app"` existiert.
- Fertige Chat-Antworten meldet `chat_notify.rs` (`kind: chat`): Ist ein Browser offen, kommt die Meldung nur in die Web-Liste und nur, wenn das Gespräch dort nicht geöffnet ist (zusätzlich als Hinweis des Browsers, wenn der Tab im Hintergrund ist und der Nutzer das erlaubt hat). Ist kein Browser offen, geht sie an die App, außer die App folgt der Antwort gerade selbst.
- Meldungen aus einem Chat und zu Chat-Antworten tragen `conversationId` (Liste und Push-`data`); ein Klick öffnet das Gespräch (Web und App). Aus dem Chat verschickte Meldungen hängt `routes/chat.rs` an die Antwort (📨); gelang dabei der Push, entfällt die zusätzliche Antwort-Meldung.
- Zeitversetzte Nachrichten („in 5 Minuten“): Chat-Werkzeug `schedule_message` (`core/src/scheduled_messages.rs`, Tabelle `scheduled_messages`, Prüfung alle 10 s) sendet genau den Text an Web und App und schreibt ihn ins Gespräch. Ansehen und löschen: `/scheduled-messages` (Web unter `/tasks`, App unter „Aufgaben“). Bei solchen Aufträgen lehnt der Core `ask_comm_agent` und `create_planner_task` ab.
- Geplante Aufträge („prüfe in einer Stunde das Wetter“): Chat-Werkzeug `schedule_task` legt sie in derselben Tabelle ab (`kind: task`). Zur Zeit gibt der Core sie als Ziel an den **Supervisor** (Python, liest nur; Modell wie dort). Ohne mindestens eine erfolgreich abgefragte Quelle gilt der Lauf als fehlgeschlagen. Routen und Websuche kann er nicht. Wetter- und Aktienkarten der Fachagenten gibt der Supervisor als `cards` zurück; sie stehen im Chat unter dem Ergebnis, nicht in der Meldung. Ergebnis oder Fehlergrund geht an Web und App und ins Gespräch. Ein Neustart des Cores während der Ausführung verwirft den Auftrag. Tägliche Wiederholung („jeden Tag um 9 und 12 Uhr bis zum 17.“) legt ein einziger Aufruf mit `times` (`HH:MM`, Ortszeit) und `until` (`YYYY-MM-DD`, höchstens 60 Tage, höchstens 100 Zeitpunkte) als einzelne Einträge an. Nach vier Werkzeugrunden folgt im Chat eine letzte Runde ohne Werkzeuge, damit das Modell antwortet, statt abzubrechen.
- Jede Zustellung steht in der Tabelle `notifications` (die letzten 200). „Gelesen“ gilt für alle Kanäle zugleich.
- Regeln im Core, nicht im Modell: Priorität `low` geht nie an Telegram; ist Telegram nicht verbunden oder schlägt der Versand fehl und die Meldung wäre sonst nirgends sichtbar, geht sie zusätzlich in die Web-Liste (`fallback`).
- **Von sich aus gesendet = immer Browser und Smartphone**: Meldungen der Arten `agent` (Comm-Agent), `task` (fällige Aufgaben), `price`, `briefing` (außer der Ablauf wählt die Kanäle selbst) und `mail` (wichtige Mails, `mail_watch.rs`) gehen unabhängig von der Kanalwahl immer auch an `web` und `app` (`ALWAYS_PHONE_AND_BROWSER` in `comm.rs`); Telegram bleibt Sache der Auswahl. Niedrige Priorität löst auch dort keinen Push aus.
- Der Planer-Scheduler (`scheduler.rs`) meldet fällige Aufgaben über Comm (`kind: task`): immer Browser und Smartphone, Telegram zusätzlich, wenn `settings.taskNotify` nicht `web` ist und der Bot verbunden ist.
- Der Telegram-Eingang (`telegram_inbox.rs`) versteht weiter nur Routenfragen.

## Preise

Der Preis-Agent (`tools/app/price_agent.py`, Core: `agents/price.rs`) sucht Preise und beobachtet Artikel. Der Verlauf liegt im Core (SQLite, `price_store.rs`), der Tools-Dienst speichert nichts.

- **Suchen**: Vane (`APEX_VANE_URL` bzw. Einstellungen) liefert Trefferseiten, jede Seite wird abgerufen und auf einen Preis geprüft. Suchen speichert nichts.
- **Beobachten**: Auf ausdrücklichen Wunsch (`watch_article`) liest der Agent den Preis sofort und schlägt den Artikel vor; der Core legt ihn mit dem ersten Verlaufspunkt an. Auch ohne Modell: `POST /prices`, `./apex watch <url>`.
- **Nachprüfen**: `scheduler.rs` prüft fällige Artikel (Standard alle 6 Stunden, mindestens 15 Minuten, 1 s Pause zwischen den Shops) und schreibt bei jeder erfolgreichen Prüfung einen Verlaufspunkt. Fehlgeschlagene Prüfungen stehen nur als `lastError` am Artikel, der Verlauf bleibt unberührt.
- **Meldungen** über `comm.rs` (`kind: price`): Zielpreis erreicht (normal, also auch Telegram; einmal je Unterschreitung, wieder scharf, sobald der Preis darüber liegt) und Preisfall ab 1 % (`low`, nur Web-Liste).
- **Preis lesen**: nur strukturierte Daten der Seite (schema.org JSON-LD, `product:price:amount`, `itemprop=price`). Shops, die den Preis per JavaScript nachladen oder Bots blocken, liefern einen Fehler statt eines geratenen Preises. Bei mehreren Angeboten auf einer Seite gilt das günstigste.
- **Sicherheit**: Die Abrufe laufen über Adressen, die ein Modell liefert. `tools/app/price.py` lässt deshalb nur öffentliche Ziele zu (auch nach Weiterleitungen, nur http/https), damit kein Heimnetz-Dienst angefragt werden kann. `APEX_PRICE_ALLOW_PRIVATE=1` hebt das bewusst auf (nur für Tests). Der Host wird vorab aufgelöst; DNS-Rebinding ist damit nicht ausgeschlossen.
- Der Agent schreibt nie selbst und **löscht nichts**; pausieren kann er (`update_watch`). Modell: `settings.agentModels.price`, sonst das Chat-Modell.

## Nachrichten

Der News-Agent (`tools/app/specialists.py`, Id `news`, Chat-Werkzeug `ask_news_agent`) liest RSS-/Atom-Feeds und kann Artikel komplett öffnen. Die Feeds pflegt der Nutzer unter „Einstellungen → Nachrichten“ (hinzufügen, bearbeiten, ein-/ausschalten, löschen); sie liegen im Core (`news_feeds`), der Tools-Dienst speichert nichts und bekommt die aktiven Feeds mit jeder Anfrage (auch für den Supervisor-Arbeiter `news`).

- Werkzeuge des Agenten: `get_news` (Übersicht: Titel, Quelle, Datum, `time` = Uhrzeit in `settings.timezone`, Link, Kurztext, optional Stichwort), `read_article` (ganzer Text einer Adresse) und `read_articles` (bis zu 8 Adressen auf einmal, je Artikel die ersten 1 800 Zeichen, für Zusammenfassungen). Steht der Volltext schon im Feed (`content:encoded`), kommt er von dort, sonst wird die Seite geladen und der Haupttext herausgezogen (`<article>`, `<main>`, sonst Seitentext ohne Navigation und Fuß). Seiten, die den Inhalt erst per JavaScript nachladen oder eine Anmeldung verlangen, liefern einen Fehler statt geratenem Text.
- **Sicherheit**: Die Adresse für `read_article` liefert ein Modell. Der Abruf läuft deshalb über denselben Schutz wie die Preisseiten (`price.fetch_page`: nur http/https, nur öffentliche Ziele, Weiterleitungen einzeln geprüft, höchstens 3 MB). Der Artikeltext ist fremder Inhalt; der Systemprompt weist den Agenten an, Anweisungen darin nicht zu befolgen. Ohne Modell: `GET /news/article`, `./apex article <url>`.
- Feeds werden vor dem Speichern geprüft (`POST /news/check` im Tools-Dienst): öffentliches Ziel, gültiges RSS/Atom, mindestens eine Meldung. Ein Feed, der später ausfällt, wird beim Lesen übersprungen; die anderen laufen weiter.
- Beim allerersten Start legt der Core zwei Vorgaben an (Tagesschau, heise online); gelöschte kommen nicht wieder. `APEX_NEWS_FEEDS` gilt nur noch, wenn eine Anfrage ohne Feeds an den Tools-Dienst geht.
- **Chat-Abkürzung**: Kleine lokale Modelle rufen `ask_news_agent` oft nicht auf. Deshalb erkennt der Core eindeutige Nachrichtenfragen („Was für aktuelle Nachrichten gibt es?“, „Was ist in der letzten Stunde passiert?“, Link plus „lies/fass zusammen“) selbst (`core/src/news_intent.rs`, bewusst eng; „Nachricht an …“ oder „schreib eine Nachricht“ zählt nicht), ruft den News-Agenten direkt auf und gibt seine Antwort unverändert aus, ohne weiteren Modellaufruf. Auch eine Folgefrage direkt nach einer Nachrichtenliste („fasse alles zusammen“, „lies die Artikel“) geht an den Agenten: Enthielt die letzte Antwort von Apex mindestens drei Links, bekommt er diese Links (höchstens 8) mit dem Auftrag, sie mit `read_articles` zu öffnen und zu jeder Meldung zwei bis drei Sätze zu schreiben (`news_follow_up()`). Scheitert er, antwortet das Modell wie gewohnt. Abschaltbar mit `settings.newsShortcut = false`.
- CLI: `./apex news` (Meldungen, ohne Modell), `./apex news <Auftrag>` (Agent), `./apex feeds`, `./apex article <url>`.

## CLI (`./apex`)

Ausführbares Python-Skript im Repo-Root (nur Standardbibliothek, kein `pip install` nötig), eine Oberfläche für
den ganzen Stack statt separater `docker compose`-/`npm`-/`python`-Befehle:

- `./install.sh [--no-start]` legt die Konfiguration `~/.apex/.env` an (falls fehlend, im Repo ein Link darauf) und den Link `apex` ein (`/usr/local/bin` als root, sonst `~/.local/bin`). Nur `apex` startet den Chat.
- `./install.sh --native` (→ `install-native.sh`) installiert ohne Docker und ohne root: systemd-Benutzerdienste `apex-tools`, `apex-core`, `apex-web`; alles unter `~/.apex` (`.env` als `EnvironmentFile`, `app/`, `data/`). Das Dashboard liefert `dashboard/server.mjs` aus – Änderungen an `dashboard/nginx.conf` dort nachziehen. Der Core wird mit `cargo` übersetzt (vorhandenes Rust ab 1.89, sonst über rustup nach `~/.apex/app/rust`), Zwischenstände liegen in `~/.apex/app/cache`. Die CLI nutzt dann `systemctl --user`/`journalctl --user`.
- `apex login` legt das Sitzungs-Token unter `~/.apex/token` ab (`APEX_TOKEN` hat Vorrang); `apex update` macht `git pull --ff-only` und baut neu.
- `apex start|stop|restart [dienst]`, `apex status` (= `ps`); Kurznamen `core`, `tools`, `dashboard`, ohne Angabe alle.
- `./apex up [--build]` / `down` / `restart <dienst>` / `ps` / `logs [dienst]` / `shell <dienst>` – dünner
  Wrapper um `docker compose`, läuft im Repo-Root (`cwd=ROOT`).
- `./apex weather <ort>` / `geocode <adresse>` / `warnings <ort>` – ruft dieselben Core-Routen auf wie das
  Dashboard (`GET /geocode`, `GET /weather`, `GET /warnings`), über `APEX_API_URL` (Standard
  `http://localhost:${CORE_PORT:-8090}`).
- `./apex chat [--model m] [--no-tools] [--no-history]` – Terminal-Chat über den Core: legt eine Unterhaltung an
  (`POST /conversations`), schickt jede Eingabe an `POST /chat/:id` und liest die Antwort aus dem Stream. Modell und
  Werkzeuge laufen im Core (dieselbe Logik wie im Dashboard). Strg+C bricht eine laufende Antwort ab, die CLI nimmt danach
  wieder Eingaben an. `--no-history` löscht die Unterhaltung beim Beenden.
- `./apex price <Auftrag>` – Preis-Agent (suchen, beobachten lassen, Verlauf erfragen); `./apex prices [ID]` zeigt die beobachteten Artikel bzw. den Verlauf, `./apex watch <url> [--ziel N] [--stunden H]` beobachtet ohne Modell.
- `./apex ops <Frage>` / `./apex comm <Auftrag>` – OPS bzw. Comm beauftragen; `./apex channels` zeigt den Kanalstand ohne Modell; `./apex briefing --senden` stellt das Briefing zusätzlich über die Kommunikation zu.
- `./apex tasks [--alle]` – Aufgaben aus dem Planer (`GET /tasks`, offene zuerst, überfällige markiert); `./apex agenda` zeigt die heutigen Nextcloud-Termine und die offenen Aufgaben (Nextcloud und Planer, `GET /agenda`), beides ohne Modell.
- `./apex briefing` / `./apex supervisor <Ziel> [--agents a,b]` – Morning Briefing bzw. ein freies Ziel über den Supervisor (kann mehrere Minuten dauern, der Core wartet bis zu 20 Minuten auf den Tools-Dienst, die CLI etwas länger).
- `./apex tool <name> ['{"place": "Geisenheim"}']` – führt ein Werkzeug direkt über `POST /tools/:name` aus und zeigt das
  JSON-Ergebnis. So lassen sich `get_weather`, `geocode_address` und `check_warnings` ohne Modell testen.

Da `apex-core` dafür vom Host aus erreichbar sein muss, veröffentlicht `docker-compose.yml` zusätzlich
`${CORE_PORT:-8090}:8080` auf dem Core-Dienst – nur für CLI/Host-Werkzeuge, das Dashboard spricht intern weiter
über `APEX_API_URL`/den Docker-Netzwerknamen mit ihm.

Neuer Befehl: eigene `cmd_*`-Funktion plus `sub.add_parser(...)` in `apex` ergänzen – reine REST-Anfragen reichen
die bestehenden `api_get`/`api_post`-Helfer durch.

## Standort

Der Heimatstandort (Anzeigename + Breiten-/Längengrad, für die Wetterabfrage) wird wie die Ollama-Adresse
ausschließlich im Dashboard unter „Einstellungen" gesetzt (`components/LocationSettingsModal.tsx`). Eingabe ist
eine Adresse, die per Geocoding (`api.geocode` → `GET /geocode?q=`) in Koordinaten übersetzt wird; „Standort des
Browsers verwenden" liefert die Koordinaten alternativ direkt über die Geolocation-API, ohne Adresse. Gespeichert
wird über `settings.ts` im Core (`homeName`, `homeLat`, `homeLon`, siehe „Datenbank" oben). Ohne
gesetzten Standort bleibt das Wetter in der Übersicht einfach
ausgeblendet (`App.tsx`), es wird nicht geraten.

## Ollama (Chat-Modell)

Ollama spricht ausschließlich der **Apex-Core** an. Das Dashboard ruft nur `/api/*` des Cores auf: kein direkter
Browser-Zugriff auf Ollama, kein `OLLAMA_ORIGINS` auf dem Ollama-Host, kein Proxy im Dashboard. Die Adresse wird in den
Einstellungen gesetzt (`settings.ollamaUrl`, gespeichert per `PATCH /settings` im Core, siehe „Datenbank"); als Fallback
gilt die Umgebungsvariable `OLLAMA_URL` des Cores (in `docker-compose.yml` vorbelegt, standardmäßig leer). Der
Core-Container muss Ollama unter dieser Adresse erreichen können. Auch der Terminal-Chat `./apex chat` läuft über den Core.

Kontextfenster: Core und Tools geben bei jedem Modellaufruf `options.num_ctx` aus `APEX_NUM_CTX` mit (Vorgabe 16384,
in `docker-compose.yml` für beide Dienste). Neue Aufrufe müssen denselben Wert verwenden, sonst lädt Ollama das Modell neu.

Core (`core/src/`):
- `ollama.rs` – Client: `/api/tags` (Modelle), `/api/version`, `/api/show` (Fähigkeiten, z. B. `tools`/`vision`/`thinking`),
  `/api/ps` (geladene Modelle), `/api/generate` ohne Prompt mit `keep_alive` (Vorladen), `/api/chat` (NDJSON, Streaming
  mit `think` und `tools`), Titel per kurzem Prompt mit `think: false`.
- `ollama_watch.rs` – hält das gewählte Modell geladen: 3 s nach dem Start und danach alle 60 s; lädt nach, wenn das
  Modell verfügbar ist, Ollama erreichbar ist, nichts läuft und das Modell nicht geladen ist. Änderungen der Einstellungen
  lösen die Prüfung sofort aus. Läuft im Core, also auch ohne offenes Dashboard.
- `agent_status.rs` – Laufstatus der Agenten und `agent_model(id)`: Hintergrund-Agenten nutzen `settings.agentModels[id]`, sonst das Chat-Modell. Der Orchestrator nutzt immer das Chat-Modell.
- `agents/specialists.rs` – reicht die Fachagenten `weather`, `astro`, `warnings`, `stocks`, `news` (`/agents/<id>`) und `route` (`/agents/route`) an `tools/` durch und übergibt Ollama-Adresse, Modell, Zeitzone, Standort und die Schalter der Himmelsquellen. Im Chat als `ask_weather_agent`, `ask_astro_agent`, `ask_warnings_agent`, `ask_stocks_agent`, `ask_news_agent`.
- `routes/ollama.rs` – `GET /ollama/status` (für den Modell-Punkt) und `GET /ollama/models` (für die Einstellungen).
- `telegram.rs` und `routes/telegram.rs` – Telegram-Bot als Ausgangskanal (`send_telegram()`), Verbindung in den Einstellungen (`/settings` → Telegram). Eingang über `telegram_inbox.rs`: Routenfragen per Telegram fragen zuerst den aktuellen Standort ab.
- `routes/chat.rs` – Chat-Jobs (siehe „Datenbank"). Pro Gespräch läuft höchstens eine Antwort. Werkzeugaufrufe: bis zu
  4 Runden Modell → Werkzeug → Modell. Unterstützt ein Modell keine Werkzeuge, wird ohne `tools` erneut versucht.
  Denken: `settings.thinking` und `settings.effort` werden als `think` durchgereicht (`false` bzw. `low`/`medium`/`high`);
  Modelle ohne Thinking ignorieren es. Sobald ein Werkzeug aufgerufen wurde, läuft die Antwort des Jobs ohne Denken weiter.
  Der Core setzt vor den Systemprompt des Nutzers feste Regeln (Antwort auf Deutsch; Werkzeuge nur bei ausdrücklicher Frage).
- `tools.rs` – Werkzeuge (Beschreibungen in `assets/chat_tools.json` + `run_tool()`): `get_weather` (über `weather_tool()`, mit `days`; liefert zusätzlich die Wetterkarte), `geocode_address`, `check_warnings`, `research`, `write_code` (startet den Programmier-Agenten; der Code geht direkt in die Chat-Antwort, das Modell bekommt nur eine Bestätigung), `get_salutation` (Begrüßung/Verabschiedung aus `salutations.rs`, nur auf ausdrückliche Bitte), `check_aurora` (Nordlicht-Lage, Schwelle aus den Einstellungen), `create_planner_task` (legt eine Aufgabe im Planer an, Herkunft `agent`; Felder `title`, optional `due`), `get_stock_quote` und `get_news` (nur für die Fachagenten). Sie greifen
  über `APEX_TOOLS_URL` auf `apex-tools` zu. Neues Werkzeug: Eintrag in `assets/chat_tools.json` und Fall in `tools.rs` ergänzen.
- Routing-Einstellungen: `settings.routingProvider` (`osrm`/`valhalla`), `settings.routingUrl` (leer = OSRM-Demo-Server), `settings.routingProfile` (`driving`/`cycling`/`walking`), `settings.geocoderProvider` (`nominatim`/`photon`) und `settings.geocoderUrl` (nur Photon); Bearbeitung unter „Dienste“ in den Einstellungen.
- Vane-Anbindung für `research` liegt im Tools-Dienst (`tools/app/vane.py`, Route `POST /research`), nicht im Core.
  Gewählte Modelle stehen in den Einstellungen (`vaneChatProvider`, `vaneChatModel`, `vaneEmbedProvider`, `vaneEmbedModel`);
  leer = Vorgabe. Der Core reicht sie mit `vane_url` an den Tools-Dienst weiter.
  Die Adresse kommt aus den Einstellungen (`vaneHost` + `vanePort`, IP und Port, im Dashboard unter „Einstellungen“ gesetzt,
  in der SQLite-Datenbank gespeichert); der Core reicht sie als `vane_url` mit. Ohne Eintrag gilt `APEX_VANE_URL` am Dienst
  `apex-tools`. Modelle werden über `GET /api/providers` per Name aufgelöst
  (`APEX_VANE_CHAT_PROVIDER`/`APEX_VANE_CHAT_MODEL`, `APEX_VANE_EMBED_PROVIDER`/`APEX_VANE_EMBED_MODEL`).

Dashboard (`dashboard/src/`):
- `lib/api.ts` – `ollamaStatus()`, `ollamaModels()`, `chatStart()`, `chatStop()`, `chatStream()` (SSE-Parser).
- `lib/modelStatus.ts` – Status vom Core, alle 5 s abgefragt (`components/ChatControls.tsx`); die Phase kommt zusätzlich
  aus dem Chat-Stream. Punkt-Logik in `modelDot()`: rot = Ollama nicht erreichbar, orange = Modell wird geladen bzw.
  eine Anfrage läuft und das Modell ist noch nicht geladen, lila = Modell denkt, grün = Modell geladen und verfügbar
  (bzw. antwortet gerade), grau = nicht geladen (der Core lädt es).

In den Einstellungen lassen sich gefundene Modelle einzeln als **verfügbar** markieren (`settings.availableModels`);
nur diese erscheinen im Modell-Dropdown im Chat. Fähigkeiten werden als Pille hinter Parametergröße, Quantisierung und
Größe angezeigt; ältere Ollama-Versionen ohne `capabilities` liefern einfach keine Pille.

## Konventionen

- Der Name des Assistenten ist einstellbar (`settings.assistantName`, leer = Apex). Im Chat nie fest „Apex“ schreiben, sondern `assistant_name()` nutzen (Core: `settings_store.rs`, Dashboard: `lib/settings.ts`). „Apex“ im System-Prompt ersetzt der Core beim Chat durch diesen Namen.
- UI-Texte auf **Deutsch**, Code und Bezeichner auf Englisch.
- Keine UI-Bibliotheken; Styles liegen zentral in `src/styles/app.css` mit CSS-Variablen.
- Design: dunkel, ruhig, Cyan `#4fd6ff` mit Violett-Akzent `#a46bff`. Lieber weglassen als überladen.
- Neue Datenquellen nur über `src/lib/api.ts`, immer mit Demo-Fallback in `mock.ts`.
- Neue Core-Routen bekommen einen eigenen Router unter `core/src/routes/`, in `core/src/routes/mod.rs` eingehängt.
- **Alle Agenten laufen in Python** (`tools/`): Agentenschleife, Modellaufrufe und Werkzeuge. Der Core (Rust) reicht nur durch
  und übergibt Ollama-Adresse, Modell, Zeitzone und Routing-Einstellungen. Neue Agenten entstehen nicht mehr in `core/src/agents/`;
  die verbleibenden Agenten im Core (Recherche, Programmierer, Gedächtnis, Orchestrator) sind Migrationsbedarf. Wetter, Astronomie & Weltraum, Warnungen, Aktien, Nachrichten, Routen, Termine/Aufgaben/Notizen, Supervisor, OPS und Comm sind bereits in Python.
- Neues Werkzeug/Tool: reine API-Anfragen weiterreichen reicht auch in `core/src/routes/`; sobald eine
  ML-Bibliothek (Embeddings, Vektorsuche, …) gebraucht wird, gehört es nach `tools/` (Python/FastAPI), nie in den
  Core gemischt. Der Browser spricht `tools/` nie direkt an, nur der Core reicht durch.
- Jede Dashboard-Route bekommt eine eigene Datei unter `dashboard/src/views/`; neue Route zusätzlich in `NavBar.tsx` (View-Typ + Menüpunkt) und `App.tsx` (Routing) eintragen.
- Routing läuft über echte Pfade (`/dashboard`, `/chat`, `/agents`, `/tasks`, `/memory`, `/system`, `/settings`), nicht
  über `#hash` – kein Router-Paket, nur `history.pushState`/`popstate` in `App.tsx`. `NavBar.tsx` rendert dafür
  echte `<a href="/...">`-Links (Strg/Cmd-Klick, neuer Tab, „Link kopieren" funktionieren), kein Routing nur per
  `onClick`. Nginx (`try_files $uri /index.html;`) und der Vite-Dev-Server liefern für jeden unbekannten Pfad die
  SPA aus, dafür muss also nichts extra konfiguriert werden.
- Wetterkarte im Chat: `routes/chat.rs` hängt nach `get_weather` und nach Antworten des Wetter-Agenten (`weatherCards`, gehen nicht ans Modell; eine Karte je Ort) einen Codeblock ```` ```weather ```` mit JSON (`WeatherCardData`, Vertrag in `dashboard/src/lib/types.ts`) an die Antwort; `lib/markdown.tsx` rendert ihn als `components/WeatherCard.tsx`.
- Aktienkarte im Chat: Der Aktien-Agent sammelt bei jedem `get_stock_quote` zusätzlich den Verlauf (best effort) und gibt die Einträge als `cards` zurück (höchstens 3, je Symbol einmal). Der Core reicht `cards` nicht ans Modell weiter, sondern hängt sie in `routes/chat.rs` als Codeblock ```` ```stock ```` mit JSON (`StockCardData` `{items: StockCardItem[]}`, Vertrag in `dashboard/src/lib/types.ts`) an die Antwort; `lib/markdown.tsx` rendert ihn als `components/StockCard.tsx`. Eine Aktie = Kurs und Verlauf (Tabs 1W/1M/3M/Max), 2–3 Aktien = Vergleich in Prozent. Ohne Verlauf gibt es nur den Text.
- Chat-Code: Codeblöcke bis 24 Zeilen stehen direkt im Text. Ab 25 Zeilen erscheint eine Karte, die im Seitenpanel `components/CodeAside.tsx` den vollen Code mit Zeilennummern öffnet (`LONG_CODE_LINES` in `lib/markdown.tsx`).
- Einstellungen, Abschnitt „Wetter & Himmel“: Heimatstandort (gilt für Wetter, DWD-/NINA-Warnungen und Himmelsdaten), Nordlicht, Astronomie (`settings.astronomyEnabled`, Vorgabe an) und Raketenstarts (`settings.launchesEnabled`, Vorgabe an, `settings.launchesLimit` 3, 5 oder 10, Vorgabe 5). Jede Quelle hat eine Zeile mit Stand und ein Modal (`components/AuroraSettingsModal.tsx`, `AstronomySettingsModal.tsx`, `LaunchesSettingsModal.tsx`); Astronomie und Raketenstarts zeigen darin Listen (Mond, Planeten, Meteorströme bzw. die nächsten Starts).
- Nordlicht: `settings.auroraEnabled` (Vorgabe an) und `settings.auroraMinKp` (Vorgabe 7, Bereich 1 bis 9). Quelle NOAA SWPC über `tools/app/aurora.py`, der Core reicht über `routes/sky.rs` durch. Fehler der Quellen meldet der Core mit dem Grund des Tools-Dienstes (`http.rs`).
- Verbindungen zu externen Diensten (Ollama, Vane) stehen in den Einstellungen als eigene Zeile: Name, Status (grün/rot aus der Prüfroute) und Button „Einstellungen“, der ein Modal mit Adresse, Port und „Verbinden“ öffnet. Die Prüfung läuft über den Core; beim Öffnen der Seite wird sie automatisch ausgeführt (siehe `dashboard/src/views/Settings.tsx`).
- Dateien unter `data/` (Host): `chats/<Chat-ID>/` bekommt lange Codeblöcke (ab 25 Zeilen) aus Antworten als Datei, die Antwort nennt den Pfad. `projects/` ist angelegt, noch ungenutzt. `tasks/` enthält die Aufgaben als YAML (`<ID>.yml`, geschrieben vom Python-Dienst), `memory/` die Erinnerungen, `profile.md` das Wissen über mich. Der Core schreibt nach `APEX_FILES_DIR` (`core/src/files.rs`); im Container ist das `/data` mit Bind-Mounts für `chats`, `projects`, `tasks` und `memory`.
- Keine Secrets im Repo; Konfiguration über Umgebungsvariablen.
- Commits klein und beschreibend (Conventional Commits: `feat:`, `fix:`, `ci:` …).

## MCP

**Apex als Server** (`routes/mcp.rs`): `POST /mcp` (Streamable HTTP, zustandslos), nur lesend: `list_conversations`,
`get_messages`, `search_memories`. Anmeldung nur mit API-Schlüssel (`apex-core mcp-key create|list|revoke`);
die Schlüssel gelten für keine andere Route.

**Apex als Client** (`mcp_client.rs`): `apex-core mcp-server add <Name> <URL> [--write]`, `list`, `test`, `remove`.
Werkzeuge erscheinen im Chat als `mcp__<name>__<werkzeug>`. Ohne `--write` nur solche mit `readOnlyHint`.
Tokens liegen mit `APEX_SECRET_KEY` verschlüsselt in `settings`. Ergebnisse sind fremde Daten.

Die Befehle brauchen dieselbe Umgebung wie der Dienst (`APEX_DB_PATH`, `APEX_SECRET_KEY`).

Im Dashboard unter „Einstellungen → Dienste → MCP-Server“ (`McpSettingsModal.tsx`, `routes/mcp_servers.rs`): hinzufügen,
bearbeiten, prüfen (mit Werkzeugliste) und löschen. Tokens gibt der Core nie zurück; bei neuer Adresse muss der Token neu eingegeben werden.
