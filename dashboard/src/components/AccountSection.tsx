import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../lib/api';
import type { AccountInfo, SessionInfo } from '../lib/types';

const when = (iso: string) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function deviceLabel(s: SessionInfo): string {
  const kind = s.client === 'app' ? 'Android-App' : 'Browser';
  const ua = s.userAgent ?? '';
  const hint = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iOS' : /Windows/i.test(ua) ? 'Windows' : /Mac/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : '';
  return hint ? `${kind} · ${hint}` : kind;
}

/** Konto ändern (Benutzername, E-Mail, Passwort) und Übersicht der angemeldeten Geräte. */
export function AccountSection() {
  const [acc, setAcc] = useState<AccountInfo | null>(null);
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [nameMsg, setNameMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [nameBusy, setNameBusy] = useState(false);

  const load = () => api.authAccount().then((a) => {
    setAcc(a);
    setUsername(a.username);
    setEmail(a.email ?? '');
    setDisplayName(a.displayName ?? '');
  }).catch(() => setAcc(null));

  useEffect(() => { void load(); }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!acc) return;
    if (newPassword && newPassword !== repeat) {
      setMsg({ kind: 'error', text: 'Die neuen Passwörter stimmen nicht überein.' });
      return;
    }
    const body: { username?: string; email?: string; currentPassword: string; newPassword?: string } = { currentPassword };
    if (username.trim() !== acc.username) body.username = username.trim();
    if (email.trim() !== (acc.email ?? '')) body.email = email.trim();
    if (newPassword) body.newPassword = newPassword;
    if (Object.keys(body).length === 1) {
      setMsg({ kind: 'error', text: 'Nichts geändert.' });
      return;
    }
    setBusy(true);
    try {
      await api.authUpdateAccount(body);
      setCurrentPassword('');
      setNewPassword('');
      setRepeat('');
      setMsg({ kind: 'ok', text: newPassword ? 'Gespeichert. Andere Geräte wurden abgemeldet.' : 'Gespeichert.' });
      await load();
    } catch (err) {
      setMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function saveDisplayName(e: FormEvent) {
    e.preventDefault();
    setNameMsg(null);
    setNameBusy(true);
    try {
      const saved = await api.authSetDisplayName(displayName.trim());
      setDisplayName(saved.displayName ?? '');
      setNameMsg({ kind: 'ok', text: saved.displayName ? 'Anzeigename gespeichert.' : 'Anzeigename entfernt.' });
      await load();
    } catch (err) {
      setNameMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setNameBusy(false);
    }
  }

  async function revoke(s: SessionInfo) {
    if (s.current) {
      await api.authLogout();
      location.reload();
      return;
    }
    await api.authRevokeSession(s.id);
    await load();
  }

  if (!acc) return null;

  return (
    <div className="account">
      <h2 className="settings-section">Konto</h2>

      <form className="account-form" onSubmit={saveDisplayName}>
        <label className="login-field">
          <span className="label">Anzeigename</span>
          <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={64} placeholder="z. B. Christian Heinisch" autoComplete="name" />
        </label>
        <div className="status small">Wird in der App und in Begrüßungen angezeigt, nicht der Benutzername.</div>
        {nameMsg && <div className={nameMsg.kind === 'ok' ? 'account-ok' : 'login-error'}>{nameMsg.text}</div>}
        <button type="submit" className="btn" disabled={nameBusy}>Anzeigename speichern</button>
      </form>

      <form className="account-form" onSubmit={save}>
        <label className="login-field">
          <span className="label">Benutzername (Anmeldung)</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label className="login-field">
          <span className="label">E-Mail-Adresse</span>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="optional" autoComplete="email" />
        </label>
        <label className="login-field">
          <span className="label">Neues Passwort</span>
          <input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="leer lassen, wenn unverändert" autoComplete="new-password" />
        </label>
        {newPassword && (
          <label className="login-field">
            <span className="label">Neues Passwort wiederholen</span>
            <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" />
          </label>
        )}
        <label className="login-field">
          <span className="label">Aktuelles Passwort</span>
          <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {msg && <div className={msg.kind === 'ok' ? 'account-ok' : 'login-error'}>{msg.text}</div>}
        <button type="submit" className="btn" disabled={busy || !currentPassword}>Speichern</button>
      </form>

      <h3 className="account-sub">Angemeldete Geräte</h3>
      <div className="account-sessions">
        {acc.sessions.map((s) => (
          <div key={s.id} className="account-session">
            <div className="grow">
              <div className="label">{deviceLabel(s)}{s.current ? ' · dieses Gerät' : ''}</div>
              <div className="status small">Zuletzt aktiv {when(s.lastUsed)} · gültig bis {when(s.expiresAt)}</div>
            </div>
            <button type="button" className="btn" onClick={() => void revoke(s)}>{s.current ? 'Abmelden' : 'Beenden'}</button>
          </div>
        ))}
        {acc.sessions.length === 0 && <div className="status small">Keine aktiven Sitzungen.</div>}
      </div>
    </div>
  );
}
