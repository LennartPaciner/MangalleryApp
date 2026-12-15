/** Eingabefelder und offene Overlays (Auswahllisten, Menüs, Dialoge) behalten ihre Tasten */
export function isTyping(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (!target) return false;
  return (
    target.isContentEditable ||
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) ||
    target.closest('.cdk-overlay-container') !== null ||
    // Offene Auswahlliste, Menü oder Dialog (alle mit Hintergrund-Overlay)
    document.querySelector('.cdk-overlay-backdrop') !== null
  );
}

/** Pfeil links/rechts ohne Zusatztaste (Alt + Pfeil u. ä. bleiben dem System): +1 rechts, -1 links */
export function horizontalArrow(event: KeyboardEvent): 1 | -1 | 0 {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0;
  if (event.key === 'ArrowRight') return 1;
  if (event.key === 'ArrowLeft') return -1;
  return 0;
}

/** Tastendrücke für die ganze Seite in der Capture-Phase abhören: so kommt die Ansicht vor
 *  fokussierten Bedienelementen zum Zug (z. B. wechseln Umschalter oder eine geschlossene
 *  Auswahlliste sonst mit den Pfeiltasten ihren Wert). Liefert die Funktion zum Abmelden. */
export function listenKeydownCapture(handler: (event: KeyboardEvent) => void): () => void {
  document.addEventListener('keydown', handler, true);
  return () => document.removeEventListener('keydown', handler, true);
}
