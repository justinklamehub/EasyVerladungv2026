/**
 * Recognises hardware scanner input (e.g. Zebra DataWedge) from how fast the field fills.
 * Android often reports no usable key events and no Enter, so only value changes count.
 */
export type ScanBurst = { length: number; last: number; fast: boolean };
export const emptyBurst = (): ScanBurst => ({ length: 0, last: 0, fast: true });
export const MAX_SCAN_GAP_MS = 50;
export const SCAN_IDLE_MS = 300;

export function trackInput(burst: ScanBurst, value: string, now: number): ScanBurst {
  if (!value) return emptyBurst();
  const added = value.length - burst.length;
  // Deletions, or a pause between characters, mean a person is editing.
  const fast = burst.length === 0 || (burst.fast && added > 0 && now - burst.last <= MAX_SCAN_GAP_MS);
  return { length: value.length, last: now, fast };
}
export const isScannerBurst = (burst: ScanBurst) => burst.fast && burst.length >= 6;
