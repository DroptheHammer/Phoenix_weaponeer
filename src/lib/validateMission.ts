import type { Mission } from '../types/mission.types';
import { CARD_LIGHTINGS, type CardLighting } from './cardTheme';

/**
 * The gate between a saved mission file and the store.
 *
 * A mission file is data someone else may have written — a squadron mate's
 * plan off Discord. The Rust side checks only the top-level fields and passes
 * waypoints, threats, flight and attacks through as raw JSON, so nothing else
 * stands between the file and the map.
 *
 * It checks the values the app relies on being the right kind: ids and names
 * are text, steerpoints are whole numbers, positions are real coordinates. A
 * steerpoint that is really a string of HTML is exactly what the map used to
 * paste into the page. Optional fields and profile details are left alone, so
 * an older save with fewer fields still opens.
 */
export type MissionCheck = { ok: true; mission: Mission } | { ok: false; problems: string[] };

/** A file broken everywhere should say so in a few lines, not hundreds. */
const MAX_PROBLEMS = 6;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const show = (value: unknown): string => {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};

export function validateMission(raw: unknown): MissionCheck {
  if (!isObject(raw)) return { ok: false, problems: ['the file is not a mission'] };
  const problems: string[] = [];

  const text = (obj: Json, key: string, where: string) => {
    if (typeof obj[key] !== 'string') problems.push(`${where}: ${key} must be text (got ${show(obj[key])})`);
  };
  const position = (value: unknown, where: string) => {
    const lat = isObject(value) ? value.lat : undefined;
    const lon = isObject(value) ? value.lon : undefined;
    const latOk = typeof lat === 'number' && lat >= -90 && lat <= 90;
    const lonOk = typeof lon === 'number' && lon >= -180 && lon <= 180;
    if (!latOk || !lonOk) problems.push(`${where}: not a real position (got ${show(value)})`);
  };
  /**
   * Each entry of a top-level list that is an object, with its 1-based number
   * for messages. Entries `unnumbered` picks get 0 and are left out of the
   * count, so the others keep the numbers they would have without them.
   */
  const entries = (key: string, unnumbered?: (item: Json) => boolean): Array<[Json, number]> => {
    const list = raw[key];
    if (!Array.isArray(list)) {
      problems.push(`${key} must be a list (got ${show(list)})`);
      return [];
    }
    let n = 0;
    return list.flatMap((item): Array<[Json, number]> => {
      if (isObject(item) && unnumbered?.(item)) return [[item, 0]];
      n += 1;
      if (isObject(item)) return [[item, n]];
      problems.push(`${key} entry ${n} is not an object (got ${show(item)})`);
      return [];
    });
  };

  // The desktop's Rust side already requires date, notes and the two timestamps; a
  // mission pasted or dropped as text never passes through Rust, so it is checked here.
  for (const key of ['id', 'name', 'theater', 'date', 'notes', 'createdAt', 'updatedAt']) text(raw, key, 'Mission');
  position(raw.bullseye, 'Mission bullseye');

  for (const [wp, n] of entries('waypoints')) {
    const where = `Waypoint ${n}`;
    text(wp, 'id', where);
    text(wp, 'name', where);
    text(wp, 'type', where);
    if (!Number.isInteger(wp.steerpoint)) problems.push(`${where}: steerpoint must be a whole number (got ${show(wp.steerpoint)})`);
    position(wp.coordinates, where);
    if (wp.elevation_ft != null && !(typeof wp.elevation_ft === 'number' && Number.isFinite(wp.elevation_ft))) {
      problems.push(`${where}: elevation_ft must be a number (got ${show(wp.elevation_ft)})`);
    }
  }

  // Threats the mission author hid are never named by number, and do not
  // count towards the numbers of the others: "Threat 7" on a file whose list
  // shows two would tell a planner that hidden threats are there, and how
  // many. A visible threat's number is its place in the list the planner sees.
  const hiddenThreat = (item: Json) => item.hiddenOnPlanner === true || item.hiddenOnMap === true;
  for (const [threat, n] of entries('threats', hiddenThreat)) {
    const where = n === 0 ? 'A threat' : `Threat ${n}`;
    text(threat, 'id', where);
    text(threat, 'systemId', where);
    position(threat.position, where);
    // A shared file could otherwise pass a truthy string and have the app
    // treat a threat as hidden, or not, by accident.
    for (const flag of ['hiddenOnPlanner', 'hiddenOnMap']) {
      if (threat[flag] != null && typeof threat[flag] !== 'boolean') {
        problems.push(`${where}: ${flag} must be true or false (got ${show(threat[flag])})`);
      }
    }
  }

  for (const [member, n] of entries('flightMembers')) {
    const where = `Flight member ${n}`;
    text(member, 'id', where);
    text(member, 'callsign', where);
    text(member, 'aircraftId', where);
    if (member.dcsType !== undefined) text(member, 'dcsType', where);
    // The loadout is read without a guard (the editor opens with its length) and
    // its names are drawn in the roster, so a shared file gets no latitude here.
    if (!Array.isArray(member.loadout)) {
      problems.push(`${where}: loadout must be a list (got ${show(member.loadout)})`);
    } else {
      member.loadout.forEach((item: unknown, i: number) => {
        const line = `${where} loadout line ${i + 1}`;
        if (!isObject(item)) {
          problems.push(`${line} is not an object (got ${show(item)})`);
          return;
        }
        text(item, 'weaponType', line);
        if (!(typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 0)) {
          problems.push(`${line}: quantity must be a number, zero or more (got ${show(item.quantity)})`);
        }
        if (item.weaponId !== undefined) text(item, 'weaponId', line);
      });
    }
  }

  for (const [attack, n] of entries('attacks')) {
    const where = `Attack ${n}`;
    text(attack, 'id', where);
    text(attack, 'targetWaypointId', where);
    text(attack, 'attackerId', where);
    text(attack, 'profileType', where);
    if (!isObject(attack.profile)) {
      problems.push(`${where}: profile is missing (got ${show(attack.profile)})`);
    } else {
      // A custom IP or a standoff release point is a free lat/lon a planner
      // placed on the map — unlike an ipWaypointId, it is never itself
      // checked against a real waypoint, so a shared mission file could
      // otherwise smuggle anything through it onto the map's marker HTML.
      if (attack.profile.customIp != null) position(attack.profile.customIp, `${where} custom IP`);
      if (attack.profile.releasePoint != null) position(attack.profile.releasePoint, `${where} release point`);
    }
    if (attack.strikeId != null) text(attack, 'strikeId', where);
    // These are printed on the card and worked with.
    for (const key of ['rippleInterval_ft', 'rippleInterval_ms']) {
      const v = attack[key];
      if (v != null && !(typeof v === 'number' && Number.isFinite(v) && v > 0)) {
        problems.push(`${where}: ${key} must be a number above zero (got ${show(v)})`);
      }
    }
    if (attack.totOffset_s != null && !(typeof attack.totOffset_s === 'number' && Number.isFinite(attack.totOffset_s))) {
      problems.push(`${where}: totOffset_s must be a number (got ${show(attack.totOffset_s)})`);
    }
  }

  // Strikes are optional: saves from before 2026-09-23 have none.
  if (raw.strikes != null) {
    for (const [strike, n] of entries('strikes')) {
      const where = `Strike ${n}`;
      text(strike, 'id', where);
      text(strike, 'name', where);
      if (!(typeof strike.spacing_s === 'number' && Number.isFinite(strike.spacing_s))) {
        problems.push(`${where}: spacing_s must be a number (got ${show(strike.spacing_s)})`);
      }
      if (!isObject(strike.ip)) {
        problems.push(`${where}: ip must be an object (got ${show(strike.ip)})`);
      } else {
        // The shared IP is drawn on the map like any custom IP.
        if (strike.ip.customIp != null) position(strike.ip.customIp, `${where} custom IP`);
        if (strike.ip.ipWaypointId != null) text(strike.ip, 'ipWaypointId', `${where} IP`);
      }
    }
  }

  if (problems.length === 0) {
    const mission = raw as unknown as Mission;
    // The card lighting is optional too, and a word this build does not know (a
    // typo, or a newer version's) is not worth refusing the file for: the cards
    // would only fall back to Day. Say so here, on a copy, so the store never
    // holds a lighting the picker cannot show.
    if (raw.cardLighting !== undefined && !CARD_LIGHTINGS.includes(raw.cardLighting as CardLighting)) {
      return { ok: true, mission: { ...mission, cardLighting: 'day' } };
    }
    return { ok: true, mission };
  }
  const extra = problems.length - MAX_PROBLEMS;
  return {
    ok: false,
    problems: extra > 0 ? [...problems.slice(0, MAX_PROBLEMS), `…and ${extra} more`] : problems,
  };
}
