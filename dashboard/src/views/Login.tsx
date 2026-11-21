import { useState, type FormEvent } from 'react';
import { api } from '../lib/api';

/** Anmeldung bzw. Ersteinrichtung des einen Kontos. Erscheint, solange keine gültige Sitzung besteht. */
export function Login({ mode, onDone }: { mode: 'setup' | 'login'; onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'setup' && password !== repeat) {
      setError('Die Passwörter stimmen nicht überein.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'setup') await api.authSetup(username.trim(), password);
      else await api.authLogin(username.trim(), password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="label">Apex</div>
        <h1>{mode === 'setup' ? 'Konto einrichten' : 'Anmelden'}</h1>
        <label className="login-field">
          <span className="label">Benutzername</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus required />
        </label>
        <label className="login-field">
          <span className="label">Passwort</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} required />
        </label>
        {mode === 'setup' && (
          <label className="login-field">
            <span className="label">Passwort wiederholen</span>
            <input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required />
          </label>
        )}
        {error && <div className="login-error">{error}</div>}
        <button type="submit" className="btn" disabled={busy}>
          {mode === 'setup' ? 'Konto anlegen' : 'Anmelden'}
        </button>
      </form>
    </div>
  );
}
