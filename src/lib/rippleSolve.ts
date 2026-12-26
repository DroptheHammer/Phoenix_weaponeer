/** What only the attack editor needs of a ripple: length to interval, and where the bombs land. */
import { bombFallVacuum } from './popupPlanning';
import { impactOffsets_ft, rippleReleaseOf, rippleSummary, stickLengthFromInterval_ft, type RippleRelease } from './ripple';
import { buildAttackPicture } from './attackPicture';
import { calculateDestination } from './coordinates';
import { isFired } from './weaponClass';
import type { IpAnchor } from './ipAnchor';
import type { Attack, Coordinates, Waypoint } from '../types';

/**
 * The time interval that makes the string that long, before snapping to what
 * the jet can set. Undefined when no interval does it: the jet would reach the
 * ground first.
 */
export function intervalForLength_ms(release: RippleRelease, pulses: number, length_ft: number): number | undefined {
  if (pulses < 2 || !(length_ft > 0)) return undefined;
  const fall = bombFallVacuum(release.height_ft, release.speed_ktas, release.dive_deg);
  // The longest interval that still has the last bomb released above the target.
  const top = fall.vy0_fps > 0 ? (release.height_ft / fall.vy0_fps / (pulses - 1)) * 1000 : 60_000;
  let low = 0;
  let high = Math.min(top, 60_000);
  if (stickLengthFromInterval_ft(release, pulses, high) < length_ft) return undefined;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    if (stickLengthFromInterval_ft(release, pulses, mid) < length_ft) low = mid;
    else high = mid;
  }
  return high;
}

export interface RippleImpacts {
  /** One per release, in release order. */
  points: Coordinates[];
  length_ft: number;
}

/** Where a saved-shape attack's string lands: along the attack heading from the target. */
export function rippleImpacts(attack: Attack, aircraftId: string | undefined, ipAnchor: IpAnchor | undefined, target: Waypoint): RippleImpacts | undefined {
  if (isFired(attack.weaponClass)) return undefined;
  const summary = rippleSummary(attack, aircraftId, rippleReleaseOf(attack.profile, target.elevation_ft));
  if (summary?.length_ft == null || summary.pulses < 2) return undefined;
  const heading = buildAttackPicture(attack, ipAnchor, target)?.attackHeading;
  if (heading == null) return undefined;
  return {
    points: impactOffsets_ft(summary.pulses, summary.length_ft, !!attack.rippleCentred)
      .map((ft) => calculateDestination(target.coordinates, ft < 0 ? heading + 180 : heading, Math.abs(ft) / 6076.12)),
    length_ft: summary.length_ft,
  };
}
