/** Scrollt nach dem Rendern zur Kachel `index` innerhalb von `host` (z. B. nach Rückkehr aus dem Vollbild). */
export function scrollToTile(host: HTMLElement, index: number): void {
  if (index <= 0) return;
  setTimeout(() => {
    const tiles = host.querySelectorAll<HTMLElement>('.image-tile');
    tiles[index]?.scrollIntoView({ behavior: 'instant', block: 'center' });
  });
}
