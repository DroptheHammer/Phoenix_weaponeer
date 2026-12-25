/**
 * The profile numbers and callout words as they stood in 0.4.0, for the checks
 * that pin a drawing by its hash (DCS World flight simulator kneeboard cards).
 *
 * In 0.4.1 some default dives moved onto their kneeboard tables' settings, and
 * a manual callout began to lead with the gauge speed. The pinned cards and the
 * census are built on the old numbers and read with the old words, so their
 * hashes did not have to change: they still prove every other stroke is as it was.
 */
type Profile = { id: string; params?: Record<string, unknown> };

const OLD_PARAMS: Record<string, Record<string, number>> = {
  'f5e.dive.man30': { releaseAltitude_ft: 4500, releaseSpeed_ktas: 450 },
  'f5e.dive.man45': { releaseAltitude_ft: 6500, releaseSpeed_ktas: 450 },
  'f5e.level.laydown': { releaseSpeed_ktas: 480 },
  'a4ec.dive.man30': { releaseAltitude_ft: 4000, releaseSpeed_ktas: 400 },
  'a4ec.dive.man45': { releaseAltitude_ft: 5500, releaseSpeed_ktas: 420 },
};
const NEW_IN_041 = ['f5e.dive.rkt30', 'a4ec.dive.rkt30', 'f1.dive.man20'];

export function profilesBefore041<P extends Profile>(profiles: P[]): P[] {
  return profiles
    .filter((p) => !NEW_IN_041.includes(p.id))
    .map((p) => (OLD_PARAMS[p.id] ? { ...p, params: { ...p.params, ...OLD_PARAMS[p.id], releaseSpeed_kias: undefined } } : p));
}

/** "450 KIAS (480 KTAS)" back to "480 KTAS", anywhere inside a picture or a card. */
export function wordsBefore041<T>(value: T): T {
  if (typeof value === 'string') return value.replace(/\d+ KIAS \((\d+) KTAS\)/g, '$1 KTAS') as T;
  if (Array.isArray(value)) return value.map(wordsBefore041) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, wordsBefore041(v)])) as T;
  }
  return value;
}
