/** Kleine Ansichts-Einstellungen (Leserichtung, Zoomstufe, Sortierung), die als neuer Standard bis
 *  zur nächsten Änderung gelten. Sie liegen im localStorage der App, nicht in der Datenbank. */

/** Gespeicherten Text lesen, wenn er einer der erlaubten Werte ist, sonst `fallback` */
export function loadSetting<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const saved = read(key);
  return saved !== null && (allowed as readonly string[]).includes(saved) ? (saved as T) : fallback;
}

/** Gespeicherte Zahl lesen, wenn sie in [min, max] liegt, sonst `fallback` */
export function loadNumber(key: string, min: number, max: number, fallback: number): number {
  const raw = read(key);
  const saved = Number(raw);
  return raw !== null && Number.isFinite(saved) && saved >= min && saved <= max ? saved : fallback;
}

export function saveSetting(key: string, value: string | number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // ohne Speicher gilt die Wahl nur bis zum Neustart
  }
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
