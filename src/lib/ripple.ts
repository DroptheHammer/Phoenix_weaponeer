/**
 * Ripple spacing: how far apart a string of bombs lands, and the setting that
 * gets a wanted length (docs/RIPPLE_PLAN.md).
 *
 * A jet takes the spacing either as a TIME between releases, and then the
 * length on the ground follows from speed, height and dive, or as a DISTANCE,
 * which its own computer keeps. A jet is only listed here once its settings
 * have been read in the module's own documents.
 *
 * Vacuum ballistics and no wind, like the rest of the planner's bomb figures.
 */
import { bombFallVacuum } from './popupPlanning';
import type { Attack, AttackProfile } from '../types/attack.types';

export type RippleControl =
  | { unit: 'ft'; step: number }
  | { unit: 'ms'; settable: { from: number; to: number; step: number }[] };

const FEET: RippleControl = { unit: 'ft', step: 1 };
/** A knob with fixed positions. */
const positions = (...ms: number[]): RippleControl => ({ unit: 'ms', settable: ms.map((v) => ({ from: v, to: v, step: 1 })) });

// The F-4E's AWRU knob (Heatblur's manual), then the same positions under its ×10 switch.
const AWRU_MS = [50, 60, 80, 100, 120, 160, 200, 250, 300, 400, 500, 600, 800, 1000];

export const RIPPLE_CONTROLS: Record<string, RippleControl> = {
  // Heatblur's F-14 manual: milliseconds, set on the RIO's wheels; Jester steps by 10. It prints no limit,
  // so the top here is only what the planner will offer.
  f14: { unit: 'ms', settable: [{ from: 10, to: 9990, step: 10 }] },
  // The A-4E-C mod's own code: a knob from 20 to 200 ms, and a ×10 switch.
  a4ec: { unit: 'ms', settable: [{ from: 20, to: 200, step: 1 }, { from: 200, to: 2000, step: 10 }] },
  f4e: positions(...AWRU_MS, ...AWRU_MS.map((v) => v * 10).filter((v) => v > 1000)),
  // ED's F-5E manual: three positions.
  f5e: positions(60, 100, 140),
  // Feet: ED's F-16C, F/A-18C and A-10C II manuals.
  f16c: FEET,
  f18c: FEET,
  a10c: FEET,
  // Feet, from Chuck's guides only; no module manual was to hand. The AV-8B is keyed in tens.
  f15e: FEET,
  av8b: { unit: 'ft', step: 10 },
};

export function rippleControlOf(aircraftId: string | undefined, deliveryMode?: string): RippleControl | undefined {
  // ED's F/A-18C manual: the same INT entry is milliseconds in MAN.
  if (aircraftId === 'f18c' && deliveryMode === 'MAN') return { unit: 'ms', settable: [{ from: 10, to: 9990, step: 1 }] };
  return aircraftId ? RIPPLE_CONTROLS[aircraftId] : undefined;
}

/** The setting the jet can actually take that is closest to the wanted one. */
export function nearestSettable(control: RippleControl, wanted: number): number {
  if (control.unit === 'ft') return Math.max(control.step, Math.round(wanted / control.step) * control.step);
  let best = control.settable[0].from;
  for (const { from, to, step } of control.settable) {
    const value = Math.min(to, Math.max(from, from + Math.round((wanted - from) / step) * step));
    if (Math.abs(value - wanted) < Math.abs(best - wanted)) best = value;
  }
  return best;
}

/** Where and how the string is released: the first bomb's numbers. */
export interface RippleRelease {
  /** Height above the target at the first release. */
  height_ft: number;
  speed_ktas: number;
  /** 0 for level flight, positive diving. */
  dive_deg: number;
}

/** Release pulses in a string: pairs leave two at a time. */
export function ripplePulses(quantity: number, pairs: boolean): number {
  return Math.max(0, Math.ceil(quantity / (pairs ? 2 : 1)));
}

/**
 * First to last impact along the ground for a time interval. The jet flies on
 * down its dive between releases, so each later bomb starts further on and
 * lower, and the string is shorter than ground speed × time.
 */
export function stickLengthFromInterval_ft(release: RippleRelease, pulses: number, interval_ms: number): number {
  if (pulses < 2) return 0;
  const after_s = ((pulses - 1) * interval_ms) / 1000;
  const first = bombFallVacuum(release.height_ft, release.speed_ktas, release.dive_deg);
  const last = bombFallVacuum(release.height_ft - first.vy0_fps * after_s, release.speed_ktas, release.dive_deg);
  return first.vx_fps * after_s + last.range_ft - first.range_ft;
}

/**
 * Each pulse's impact, in feet along the attack heading from the target.
 * First bomb on the target unless the string is centred on it.
 */
export function impactOffsets_ft(pulses: number, length_ft: number, centred: boolean): number[] {
  const gap = pulses > 1 ? length_ft / (pulses - 1) : 0;
  const start = centred ? -length_ft / 2 : 0;
  return Array.from({ length: pulses }, (_, i) => start + i * gap);
}

/**
 * The release a profile makes, for working out a time-spaced string. A level
 * release holds its height above sea level, the dives above the target. A loft
 * has none: the jet is pulling up between bombs, which this does not work out.
 */
export function rippleReleaseOf(profile: AttackProfile | undefined, targetElevation_ft: number): RippleRelease | undefined {
  if (!profile || profile.type === 'loft_ccrp' || profile.type === 'standoff') return undefined;
  const level = profile.type === 'level_ccrp';
  const height_ft = level ? profile.releaseAltitude_ft - targetElevation_ft : profile.releaseAltitude_ft;
  const speed_ktas = profile.releaseSpeed_ktas;
  if (!(height_ft > 0 && speed_ktas > 0)) return undefined;
  return { height_ft, speed_ktas, dive_deg: profile.type === 'level_ccrp' ? 0 : profile.diveAngle_deg };
}

export type RippleFields = Pick<Attack, 'releaseMode' | 'releaseQuantity' | 'rippleInterval_ft' | 'rippleInterval_ms' | 'ripplePairs' | 'rippleCentred' | 'deliveryMode'>;

export interface RippleSummary {
  /** The setting as the jet takes it, "1,080 ms" or "110 ft"; undefined until one is set. */
  setting?: string;
  /** First to last impact; undefined when there is no setting, or no way to work it out. */
  length_ft?: number;
  pulses: number;
}

/** What a saved ripple comes to for this jet; undefined when the attack is no ripple, or the jet is not listed. */
export function rippleSummary(fields: RippleFields, aircraftId: string | undefined, release: RippleRelease | undefined): RippleSummary | undefined {
  const control = rippleControlOf(aircraftId, fields.deliveryMode);
  if (fields.releaseMode !== 'ripple' || !control) return undefined;
  const pulses = ripplePulses(fields.releaseQuantity, !!fields.ripplePairs);
  const value = control.unit === 'ft' ? fields.rippleInterval_ft : fields.rippleInterval_ms;
  if (value == null) return { pulses };
  const interval = nearestSettable(control, value);
  const length_ft =
    control.unit === 'ft' ? Math.max(0, pulses - 1) * interval : release && stickLengthFromInterval_ft(release, pulses, interval);
  return { setting: `${interval.toLocaleString('en-US')} ${control.unit}`, length_ft, pulses };
}

/** The card's line under the weapon: what the string covers, rounded to the 10 ft it is good for. */
export function rippleCoverLine(summary: RippleSummary, centred: boolean): string | undefined {
  if (summary.length_ft == null || summary.pulses < 2) return undefined;
  const length = (Math.round(summary.length_ft / 10) * 10).toLocaleString('en-US');
  return `Ripple covers ${length} ft, ${centred ? 'centred on the target' : 'first bomb on the target'}`;
}
