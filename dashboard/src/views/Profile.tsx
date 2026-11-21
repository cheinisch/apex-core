import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { saveSettings, useSettings } from '../lib/settings';
import type { ProfileDoc, ProfileInterviewStep } from '../lib/types';
import { AccountSection } from '../components/AccountSection';

/** Eigenes Profil: Konto, Anmeldung und das Wissen über mich (Editor, geführtes Interview, Assistent). */
export function ProfilePage() {
  const s = useSettings();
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


  return (
    <div className="page">
      <header className="page-head">
        <div className="label">Profil</div>
        <h1>Profil</h1>
      </header>

      <section className="narrow">
        <AccountSection />
      </section>

      <section className="narrow">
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
          <label className="status small" htmlFor="use-profile">
            <input
              id="use-profile"
              type="checkbox"
              checked={s.useProfile}
              onChange={(e) => saveSettings({ useProfile: e.target.checked })}
            />{' '}
            „Wissen über mich“ im Chat verwenden
          </label>
        </div>
      </section>
    </div>
  );
}
