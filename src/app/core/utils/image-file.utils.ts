/** Natürliche Sortierung von Dateinamen: „bild (2)“ vor „bild (10)“, Groß-/Kleinschreibung egal. */
export function compareFileNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** Erzeugt den Datenbank-Dateinamen aus Rohname, Index und Ordnername. */
export function buildFileName(rawName: string, index: number, folder: string): string {
  const safe = rawName?.trim() || `image_${index + 1}`;
  const dot = safe.lastIndexOf('.');
  const baseName = dot > 0 ? safe.slice(0, dot) : safe;
  return folder ? `${folder}_${baseName}` : baseName;
}
