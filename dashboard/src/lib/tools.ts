/**
 * Werkzeuge, die das Chat-Modell per Function Calling (Ollama `tools`) selbst aufrufen
 * kann. Nutzt dieselben Core-Routen wie die Übersicht (api.weather/api.geocode) –
 * die greifen intern auf apex-tools (Python) zu, der Browser spricht apex-tools nie
 * direkt an.
 */
import { api } from './api';
import type { OllamaTool } from './ollama';

export const TOOLS: OllamaTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Aktuelles Wetter (Temperatur, kurze Beschreibung) für einen Ort oder eine Adresse abfragen.',
      parameters: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'Ortsname oder Adresse, z. B. "Geisenheim" oder "Berlin, Alexanderplatz"' },
        },
        required: ['place'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'geocode_address',
      description: 'Adresse oder Ortsname in geografische Koordinaten (Breiten-/Längengrad) übersetzen.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Adresse oder Ortsname' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'check_warnings',
      description:
        'Aktuelle Wetterwarnungen (DWD, z. B. Sturm/Starkregen/Frost) und Bevölkerungsschutz-Warnungen ' +
        '(MoWaS/KATWARN/BIWAPP/Hochwasser) für einen Ort abfragen. Gibt eine leere Liste zurück, wenn ' +
        'keine Warnungen aktiv sind.',
      parameters: {
        type: 'object',
        properties: {
          place: { type: 'string', description: 'Ortsname oder Adresse, z. B. "Geisenheim"' },
        },
        required: ['place'],
      },
    },
  },
];

/** Führt einen vom Modell angeforderten Werkzeugaufruf aus; Ergebnis geht als "tool"-Nachricht zurück ans Modell. */
export async function runTool(name: string, args: Record<string, unknown>): Promise<string> {
  try {
    switch (name) {
      case 'get_weather': {
        const place = String(args.place ?? '').trim();
        if (!place) return JSON.stringify({ error: 'kein Ort angegeben' });
        const geo = await api.geocode(place);
        const w = await api.weather(geo.lat, geo.lon);
        return JSON.stringify({ place: geo.displayName, tempC: w.tempC, summary: w.summary });
      }
      case 'geocode_address': {
        const query = String(args.query ?? '').trim();
        if (!query) return JSON.stringify({ error: 'keine Adresse angegeben' });
        return JSON.stringify(await api.geocode(query));
      }
      case 'check_warnings': {
        const place = String(args.place ?? '').trim();
        if (!place) return JSON.stringify({ error: 'kein Ort angegeben' });
        const geo = await api.geocode(place);
        const w = await api.warnings(geo.lat, geo.lon);
        return JSON.stringify({ place: geo.displayName, ...w });
      }
      default:
        return JSON.stringify({ error: `unbekanntes Werkzeug "${name}"` });
    }
  } catch (e) {
    return JSON.stringify({ error: (e as Error).message });
  }
}
