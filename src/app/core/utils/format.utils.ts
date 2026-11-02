const SIZE_UNITS = ['B', 'kB', 'MB', 'GB', 'TB'];

/** Bytegröße mit metrischen Präfixen (1 kB = 1000 B), z. B. „1,2 GB“ */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
    value /= 1000;
    unit++;
  }
  const digits = unit >= 2 ? 1 : 0;
  return `${value.toLocaleString('de-DE', { maximumFractionDigits: digits })} ${SIZE_UNITS[unit]}`;
}
