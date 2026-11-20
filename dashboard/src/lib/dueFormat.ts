/** Fälligkeit für die Anzeige: heute nur „HH:MM“, sonst „Do 20.11. 18:30“. `null` ohne Termin. */
export function formatDue(due: string | null, now: Date = new Date()): string | null {
  if (!due) return null;
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return time;
  const day = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return `${day} ${time}`;
}

/** Wert für `<input type="datetime-local">` aus einem ISO-Zeitpunkt (Ortszeit, ohne Zeitzone). */
export function toLocalInput(due: string | null): string {
  if (!due) return '';
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
