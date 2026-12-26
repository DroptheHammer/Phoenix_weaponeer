import type { KneeboardCard, KneeboardThreatItem, KneeboardDiagramData } from '../types/kneeboard.types';
import { rippleImpacts } from './rippleSolve';
import { rippleCoverLine, rippleReleaseOf, rippleDrops, rippleSummary } from './ripple';
import type { Mission } from '../types/mission.types';
import type { Attack } from '../types/attack.types';
import type { DbWeapon, FuzeOption } from '../types/weapon.types';
import { calculateBearing, calculatePointAtDistance, normalizeHeading, resolveEgressHeading, turnBetween, type Turn } from './attackGeometry';
import { popupPlanOf } from './popupPlanning';
import { loftPullUpTimer_s, resolveLoftEgressHeading } from './loftPlanning';
import { describeRunIn } from './runIn';
import { buildAttackPicture, buildSideProfile } from './attackPicture';
import { attackIpAnchor } from './ipAnchor';
import { runAttackChecks, noDataNote } from './attackChecks';
import { getTheaterInfo } from '../stores/theaterStore';
import { compareThreatsForCard, CARD_THREAT_POOL } from './cardThreats';
import { strikeCardInfo } from './strike';
import { isFired } from './weaponClass';
import { sightFigure } from './sightSetting';

// Minimal threat system shape (matches what App.tsx gets from the DB)
export interface ThreatSystemInfo {
  id: string;
  name: string;
  nato_designation?: string | null;
  threat_type?: string;
  max_range_nm: number;
}

// ─── Geo helpers ──────────────────────────────────────────────────────────────

function bearingDeg(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
): number {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLon = ((to.lon - from.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function distanceNm(
  p1: { lat: number; lon: number },
  p2: { lat: number; lon: number },
): number {
  const R = 3440.065; // Earth radius in nm
  const lat1 = (p1.lat * Math.PI) / 180;
  const lat2 = (p2.lat * Math.PI) / 180;
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLon = ((p2.lon - p1.lon) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── Coordinate formatting ────────────────────────────────────────────────────

function formatDDMMSS(deg: number, isLat: boolean): string {
  const hemi = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';
  const abs = Math.abs(deg);
  const d = Math.floor(abs);
  const minFull = (abs - d) * 60;
  const m = Math.floor(minFull);
  const s = Math.round((minFull - m) * 60);
  const dStr = isLat ? d.toString().padStart(2, '0') : d.toString().padStart(3, '0');
  return `${hemi} ${dStr}°${m.toString().padStart(2, '0')}'${s.toString().padStart(2, '0')}"`;
}

function formatCoords(lat: number, lon: number): string {
  return `${formatDDMMSS(lat, true)} ${formatDDMMSS(lon, false)}`;
}

// ─── Run-in geometry for the card ─────────────────────────────────────────────

/**
 * How the jet gets from the route onto the target, reduced to what a pilot
 * reads: the route heading, the action point and check turn, the heading of
 * the offset leg, where to turn onto the target, which way, and onto what.
 */
interface RunInGeo {
  ipName?: string;
  /** Bearing IP → target: the route leg */
  directBearing?: number;
  actionRange_nm?: number;
  offsetTurn?: Turn;
  /** Heading flown on the offset leg */
  approachHeading?: number;
  attackHeading?: number;
  /** The turn actually flown at the roll-in / pull-down / run-in start */
  turn?: Turn;
  /** Range from the target at which that turn happens */
  joinRange_nm?: number;
  joinLabel?: string;
  closes?: boolean;
  /** The offset leg does not close, so the picture leaves it out and flies straight from the IP to the join. */
  legDropped?: boolean;
}

/** The smallest turn the picture's join label names ("RIGHT onto 090°"); below it the label gives the heading alone. */
const PICTURE_TURN_MIN_DEG = 3;

function describeRunInForCard(mission: Mission, attack: Attack, target: Mission['waypoints'][number]): RunInGeo {
  const p = attack.profile;
  const anchor = attackIpAnchor(mission.waypoints, attack);
  if (!anchor) return {};
  const directBearing = bearingDeg(anchor.point, target.coordinates);
  const geo: RunInGeo = { ipName: anchor.label, directBearing };
  const story = describeRunIn(p, directBearing, target.elevation_ft ?? 0, isFired(attack.weaponClass));
  if (!story) {
    // A save that predates the action point: the heading is all we know.
    const heading = (p as { ingressHeading_deg?: number }).ingressHeading_deg ?? (p as { runInHeading_deg?: number }).runInHeading_deg;
    return { ...geo, attackHeading: heading };
  }
  if (!story.closes && (p.type === 'dive_ccip' || p.type === 'level_ccrp')) {
    // An offset leg that no longer reaches the ring (a dive saved before its ring shrank) is not drawn: the
    // picture flies straight from the IP to the join point on the stored heading's reciprocal, and turns there
    // onto that heading. The card prints that, from the same points, and no action point or approach heading.
    const joinPoint = calculatePointAtDistance(target.coordinates, normalizeHeading(story.attackHeading + 180), story.joinRange_nm);
    const turn = turnBetween(calculateBearing(anchor.point, joinPoint), story.attackHeading);
    return {
      ...geo,
      attackHeading: story.attackHeading,
      turn: turn.deg >= PICTURE_TURN_MIN_DEG ? turn : undefined,
      joinRange_nm: story.joinRange_nm,
      joinLabel: story.joinLabel,
      closes: false,
      legDropped: true,
    };
  }
  return {
    ...geo,
    actionRange_nm: story.actionRange_nm,
    offsetTurn: story.offsetTurn,
    approachHeading: story.approachHeading,
    attackHeading: story.attackHeading,
    turn: story.joinTurn,
    joinRange_nm: story.joinRange_nm,
    joinLabel: story.joinLabel,
    closes: story.closes,
  };
}

// ─── Attack param formatting ──────────────────────────────────────────────────

function formatAttackParams(attack: Attack, geo: RunInGeo): Record<string, string> {
  const p = attack.profile;
  const params: Record<string, string> = {};
  if (geo.offsetTurn && geo.actionRange_nm != null) {
    params['Action Point'] = `${geo.actionRange_nm} nm · turn ${geo.offsetTurn.direction.toUpperCase()} ${Math.round(geo.offsetTurn.deg)}°`;
    params['Approach HDG'] = fmtHeading(geo.approachHeading);
  }
  if (geo.attackHeading != null) params['Attack HDG'] = fmtHeading(geo.attackHeading);
  // A run-in that does not close can have no turn to print, as its picture's label has none: the distance alone.
  if (geo.joinRange_nm != null && (geo.turn || geo.legDropped)) {
    params[geo.joinLabel === 'pull down' ? 'Pull-down' : geo.joinLabel === 'roll in' ? 'Roll-in' : 'Run-in'] =
      `${geo.joinRange_nm.toFixed(1)} nm${geo.turn ? ` · ${geo.turn.direction.toUpperCase()} ${Math.round(geo.turn.deg)}°` : ''}`;
  }

  if (p.type === 'popup_ccip') {
    const plan = popupPlanOf(p);
    params['Run-in'] = `${p.runInAltitude_ft.toLocaleString()}' AGL @ ${p.runInSpeed_ktas} KTAS`;
    params['Pop'] = `${p.popDistance_nm.toFixed(1)} nm · ${plan.climbAngle_deg}° climb`;
    params['Pull-down'] = `${Math.round(plan.pullDownAltitude_ft).toLocaleString()}' · apex ${Math.round(plan.apexAltitude_ft).toLocaleString()}'`;
    params['Track'] = `${Math.round(plan.trackAltitude_ft).toLocaleString()}' · ${plan.trackingTime_s} s · AOD ${Math.round(plan.aimOff_ft).toLocaleString()}'`;
    params['Dive Angle'] = `${p.diveAngle_deg}°`;
    params['Release by'] = `${p.releaseAltitude_ft.toLocaleString()}' AGL`;
    params['Hard Deck'] = `${p.minAltitude_ft.toLocaleString()}' AGL`;
  } else if (p.type === 'dive_ccip') {
    params['Roll-in Alt'] = `${p.rollInAltitude_ft.toLocaleString()}' AGL`;
    params['Dive Angle'] = `${p.diveAngle_deg}°`;
    params['Release Alt'] = `${p.releaseAltitude_ft.toLocaleString()}' AGL`;
    params['Release Spd'] = `${p.releaseSpeed_ktas} KTAS`;
    params['Pullout G'] = `${p.pulloutG}G`;
  } else if (p.type === 'level_ccrp') {
    params['Release Alt'] = `${p.releaseAltitude_ft.toLocaleString()}' MSL`;
    params['Release Spd'] = `${p.releaseSpeed_ktas} KTAS`;
    params['Egress HDG'] = `${Math.round(
      resolveEgressHeading({ egressDirection: p.egressDirection ?? 'straight', egressHeading_deg: p.egressHeading_deg }, p.ingressHeading_deg),
    )}°`;
  } else if (p.type === 'loft_ccrp') {
    // The attack heading is the run-in's (printed above); a save with no IP resolved has only its own.
    if (geo.attackHeading == null) params['Attack HDG'] = fmtHeading(p.ingressHeading_deg);
    params['Run-in'] = `${p.ingressAltitude_ft.toLocaleString()}' AGL @ ${p.ingressSpeed_ktas} KTAS`;
    params['Pull-up'] = `${p.pullUpDistance_nm.toFixed(1)} nm · ${p.pullG ?? 4} G to ${p.pullUpAngle_deg}°`;
    params['Release'] = `~${p.releaseAltitude_ft.toLocaleString()}' AGL${p.releaseSpeed_ktas != null ? ` @ ${p.releaseSpeed_ktas} KTAS` : ''}`;
    if (p.bombTimeOfFlight_s != null) params['Time of Fall'] = `${p.bombTimeOfFlight_s.toFixed(1)} s`;
    params['Egress HDG'] = `${Math.round(resolveLoftEgressHeading(p, p.ingressHeading_deg))}°`;
  } else if (p.type === 'standoff') {
    params['Release HDG'] = `${p.releaseHeading_deg}°`;
    params['Release Alt'] = `${p.releaseAltitude_ft.toLocaleString()}' MSL`;
    params['Release Spd'] = `${p.releaseSpeed_ktas} KTAS`;
    params['Standoff Dist'] = `${p.standoffDistance_nm.toFixed(1)} nm`;
  }

  return params;
}

export function getProfileLabel(attack: Attack): string {
  // Built from the library: say which profile, and what the jet is doing.
  if (attack.sourceProfileName) {
    const name = attack.sourceProfileName.toUpperCase();
    return attack.deliveryMode ? `${name} · ${attack.deliveryMode}` : name;
  }
  const type = attack.profileType;
  const labels: Record<string, string> = {
    popup_ccip: 'POPUP CCIP',
    dive_ccip: 'DIVE CCIP',
    level_ccrp: 'LEVEL CCRP',
    loft_ccrp: 'LOFT CCRP',
    standoff: 'STANDOFF',
    low_angle_low_drag: 'LALD',
    high_angle_strafe: 'HAS',
  };
  return labels[type] ?? type.toUpperCase().replace(/_/g, ' ');
}

/**
 * Egress direction and heading for the card. `attackHeading` is the final
 * run-in; when the profile has no explicit egress heading the break is
 * resolved from it, the same way the map overlay does.
 */
function getEgressInfo(attack: Attack, attackHeading?: number): { direction: string; heading: number } {
  const p = attack.profile;
  if (p.type === 'popup_ccip') {
    return {
      direction: p.egressDirection.toUpperCase(),
      heading: resolveEgressHeading(p, attackHeading ?? 0),
    };
  }
  if (p.type === 'dive_ccip') {
    // The live heading, not the stored one: a dive saved before its geometry changed keeps an old
    // stored heading, and the card must print the egress its own picture draws.
    return {
      direction: p.egressDirection === 'straight' ? 'STRAIGHT' : p.egressDirection.toUpperCase(),
      heading: resolveEgressHeading(p, attackHeading ?? p.ingressHeading_deg),
    };
  }
  if (p.type === 'level_ccrp') {
    return {
      direction: (p.egressDirection ?? 'straight').toUpperCase(),
      heading: resolveEgressHeading(
        { egressDirection: p.egressDirection ?? 'straight', egressHeading_deg: p.egressHeading_deg },
        p.ingressHeading_deg,
      ),
    };
  }
  if (p.type === 'loft_ccrp') {
    return { direction: p.egressDirection.toUpperCase(), heading: resolveLoftEgressHeading(p, attackHeading ?? p.ingressHeading_deg) };
  }
  return { direction: 'STRAIGHT', heading: 0 };
}

// ─── Step generation ──────────────────────────────────────────────────────────

const fmtHeading = (h?: number) =>
  h != null && Number.isFinite(h) ? `${Math.round(h).toString().padStart(3, '0')}°` : '---';

/**
 * A LABS loft's pull-up timer. Read off the IP as it is now, not the number
 * saved with the profile, so the card always agrees with its own picture
 * (the picture is drawn from the live IP too). Undefined when the IP is inside
 * the pull-up range: there is no run-in to time.
 */
function labsTimerOf(mission: Mission, attack: Attack, target: Mission['waypoints'][number]): number | undefined {
  const p = attack.profile;
  if (attack.deliveryMode !== 'LABS' || p.type !== 'loft_ccrp') return undefined;
  const anchor = attackIpAnchor(mission.waypoints, attack);
  return anchor ? loftPullUpTimer_s(p, distanceNm(anchor.point, target.coordinates)) : p.pullUpTimer_s;
}

// ─── Diagram data: the two pictures ──────────────────────────────────────────

/**
 * The attack north-up, exactly as the planner's map draws it, and the same
 * attack as altitude against distance. Labels on the pictures are the
 * procedure; there is no text checklist on the card.
 */
function buildDiagramData(mission: Mission, attack: Attack, target: Mission['waypoints'][number]): KneeboardDiagramData | undefined {
  const p = attack.profile;
  const ipAnchor = attackIpAnchor(mission.waypoints, attack);
  const picture = buildAttackPicture(attack, ipAnchor, target);
  const side = buildSideProfile(attack, target.elevation_ft ?? 0);
  if (!picture && !side) return undefined;
  const heading = picture?.attackHeading ?? (p as { ingressHeading_deg?: number }).ingressHeading_deg ?? (p as { runInHeading_deg?: number }).runInHeading_deg;
  const egress = getEgressInfo(attack, heading);
  return {
    type: attack.profileType,
    picture,
    side,
    attackHeading_deg: heading,
    egressDirection: picture?.egressDirection ?? egress.direction,
    egressHeading_deg: picture?.egressHeading ?? egress.heading,
    wingmen: strikeCardInfo(mission, attack)?.wingmen,
    bombs: rippleImpacts(attack, mission.flightMembers.find((fm) => fm.id === attack.attackerId)?.aircraftId, ipAnchor, target)?.points,
  };
}

// ─── Main builder ─────────────────────────────────────────────────────────────

export function buildKneeboardCard(
  mission: Mission,
  attackId: string,
  weapons: DbWeapon[],
  fuzeOptions: Map<string, FuzeOption[]>,
  threatSystems: ThreatSystemInfo[],
): KneeboardCard | null {
  const attack = mission.attacks.find((a) => a.id === attackId);
  if (!attack) return null;

  const attacker = mission.flightMembers.find((m) => m.id === attack.attackerId);
  if (!attacker) return null;

  const targetWp = mission.waypoints.find((w) => w.id === attack.targetWaypointId);
  if (!targetWp) return null;

  // Weapon & fuze lookup
  const weapon = weapons.find((w) => w.id === attack.weaponId);
  const weaponName = weapon?.name ?? 'Unknown';
  // "Mk-84 attack", but "gun attack" / "rocket attack": the first word of
  // "Mk 12 20 mm" or '2.75" FFAR' says nothing.
  const fired = isFired(attack.weaponClass);
  const weaponWord = attack.weaponClass === 'gun' ? 'gun' : attack.weaponClass === 'rocket' ? 'rocket' : weaponName.split(' ')[0];

  let fuzeName = 'N/A';
  if (attack.fuzeId && weapon) {
    const fuzeList = fuzeOptions.get(weapon.id) ?? [];
    const fuze = fuzeList.find((f) => f.id === attack.fuzeId);
    if (fuze) {
      fuzeName = fuze.name;
      if (fuze.armingDelay_sec) fuzeName += ` (${fuze.armingDelay_sec}s delay)`;
    }
  }

  // Min safe alt from the weapon's frag data
  const minSafeAlt: number | undefined = weapon?.frag_min_safe_alt_ft ?? undefined;

  // Threats within 60nm of target: what can reach it first, then nearest.
  const targetPos = targetWp.coordinates;
  const nearbyThreats: KneeboardThreatItem[] = mission.threats
    .filter((t) => {
      const dist = distanceNm(targetPos, t.position);
      return dist <= 60;
    })
    .map((t) => {
      const system = threatSystems.find((s) => s.id === t.systemId);
      const dist = distanceNm(targetPos, t.position);
      const brg = bearingDeg(targetPos, t.position);
      const name = system?.nato_designation
        ? `${system.name.split(' (')[0]} (${system.nato_designation})`
        : system?.name ?? t.systemId;
      return {
        name,
        bearing_deg: Math.round(brg),
        distance_nm: dist,
        maxRange_nm: system?.max_range_nm ?? 0,
        threatType: system?.threat_type,
        notes: t.status !== 'active' ? t.status.toUpperCase() : undefined,
      };
    })
    .sort(compareThreatsForCard)
    .slice(0, CARD_THREAT_POOL);

  // IP anchor name for egress section (popup CCIP only)
  let fenceOutWaypoint: string | undefined;
  // Run-in heading: user override if set, otherwise the natural IP→Target bearing
  let runInHeading: number | undefined;
  if (attack.profile.type === 'popup_ccip') {
    const popupProfile = attack.profile;
    const anchor = attackIpAnchor(mission.waypoints, attack);
    if (anchor) {
      fenceOutWaypoint = anchor.waypoint ? `${anchor.shortLabel} - ${anchor.waypoint.name}` : anchor.label;
      runInHeading = bearingDeg(anchor.point, targetPos);
    }
    if (
      popupProfile.runInHeading_deg != null &&
      Number.isFinite(popupProfile.runInHeading_deg)
    ) {
      runInHeading = popupProfile.runInHeading_deg;
    }
  }

  const runIn = describeRunInForCard(mission, attack, targetWp);
  const egress = getEgressInfo(attack, runInHeading ?? runIn.attackHeading);

  // A card flown off a tablet must carry the same caveats the screen shows.
  // Fail warn-open: an unknown or not-yet-loaded theater is treated as
  // unverified rather than silently trusted.
  const cautions: string[] = [];
  const theater = getTheaterInfo(mission.theater);
  if (!theater?.verified) {
    cautions.push(
      `${theater?.display_name ?? mission.theater}: map projection unverified — confirm steerpoints on the F10 map`,
    );
  }
  if (attack.estimated) {
    cautions.push(
      `ESTIMATED — ${attack.sourceProfileName ?? 'this profile'} has not been flown in DCS; verify the numbers before relying on them`,
    );
  }
  // A weapon the table holds no floor for. Like the two cautions above this is a
  // caveat about the data behind the plan, so it rides in the amber strip.
  // A loft is not held to a release floor, so the missing one is no caveat there.
  const noData = noDataNote(weapon, attack.profileType);
  if (noData) cautions.push(noData);
  // The card prints the straight run its picture draws, not the plan that was saved: say so, and how to mend it.
  // (The strip draws the warning sign itself.)
  if (runIn.legDropped) {
    cautions.push(`The offset leg no longer reaches the ${runIn.joinLabel === 'run in' ? 'run-in' : 'roll-in'} — open this attack in the editor and save it`);
  }

  // Sanity checks against the weapon's own limits. On a card these are
  // printed, not hidden — a pilot must see that the numbers disagree. The
  // "no data on file" note is not one of them: it is the caution above, and
  // listing it here too would print it twice.
  const checkWarnings = runAttackChecks({
    profileType: attack.profileType,
    profile: attack.profile,
    weapon: weapon ?? null,
    targetElevation_ft: targetWp.elevation_ft,
    directBearing_deg: runIn.directBearing,
    ripple: fired ? undefined : rippleDrops(attack, attacker.aircraftId, attack.profile, targetWp.elevation_ft),
    ipToTarget_nm: (() => {
      const anchor = attackIpAnchor(mission.waypoints, attack);
      return anchor ? distanceNm(anchor.point, targetWp.coordinates) : undefined;
    })(),
  })
    .filter((c) => c.kind === undefined)
    .map((c) => c.text);

  const ripple = fired ? undefined : rippleSummary(attack, attacker.aircraftId, rippleReleaseOf(attack.profile, targetWp.elevation_ft));
  const releaseMode =
    attack.releaseMode === 'ripple'
      ? ['Ripple', attack.ripplePairs ? 'pairs' : '', ripple?.setting ?? ''].filter(Boolean).join(' ')
      : attack.releaseMode.charAt(0).toUpperCase() + attack.releaseMode.slice(1);

  return {
    id: `card-${attack.id}`,
    flightMemberId: attacker.id,
    attackId: attack.id,
    header: {
      callsign: attacker.callsign,
      // "Viper 1-1 — 30° Dive CCIP, Mk-84 attack on STPT 8 (TGT1)"
      title: `${attacker.callsign} — ${attack.sourceProfileName ?? getProfileLabel(attack)}, ${weaponWord} attack on STPT ${targetWp.steerpoint} (${targetWp.name})`,
      missionDate: mission.date,
      targetName: targetWp.name,
      targetSteerpoint: targetWp.steerpoint,
      cautions: cautions.length ? cautions : undefined,
      strikeLine: strikeCardInfo(mission, attack)?.strikeLine,
      // A manual bomb delivery's sight, worked from the attack as it stands (the pilot's own figure, a
      // squadron profile's, or the jet's table); nothing on any other attack.
      sight: (() => {
        const f = sightFigure({
          aircraftId: attacker.aircraftId,
          weaponId: attack.weaponId,
          weaponClass: attack.weaponClass,
          deliveryMode: attack.deliveryMode,
          sourceProfileId: attack.sourceProfileId,
          profile: attack.profile,
          targetElevation_ft: targetWp.elevation_ft,
          customized: attack.customized,
          own_mils: attack.sightOwn_mils,
          profile_mils: attack.sightProfile_mils,
        });
        return f ? { text: f.cardText, settable: f.settable } : undefined;
      })(),
      // The F-4E's pull-up timer, and only a LABS loft's (a CCRP loft's jet cues it
      // itself). Set before the IP, so it is a header number like the sight.
      pullUpTimer_s: labsTimerOf(mission, attack, targetWp),
    },
    targetSection: {
      name: targetWp.name,
      coordinates: formatCoords(targetPos.lat, targetPos.lon),
      coordinatesMGRS: '',
      // Whole feet: the waypoint keeps its exact elevation for the maths (run-in, checks),
      // but a card prints what a pilot reads, "5,249ft" and not "5,249.344ft". `|| 0` turns
      // the -0 that an elevation like -0.3 rounds to into a plain 0.
      elevation_ft: Math.round(targetWp.elevation_ft) || 0,
      description: targetWp.targetInfo?.description ?? '',
    },
    threatSection: { threats: nearbyThreats },
    attackSection: {
      profileType: getProfileLabel(attack),
      parameters: formatAttackParams(attack, runIn),
      diagram: buildDiagramData(mission, attack, targetWp),
    },
    weaponSection: {
      weaponName,
      quantity: attack.releaseQuantity,
      fuze: fuzeName,
      releaseMode,
      rippleLine: ripple && rippleCoverLine(ripple, !!attack.rippleCentred),
      fired: fired || undefined,
      minSafeAlt_ft: minSafeAlt,
      warnings: checkWarnings.length ? checkWarnings : undefined,
    },
    egressSection: {
      direction: egress.direction,
      heading_deg: egress.heading,
      fenceOutWaypoint,
    },
  };
}

/**
 * Generate a safe filename for a kneeboard card. Plenty of waypoints are
 * never named (see the free-text waypoint policy), so an empty targetName
 * falls back to the steerpoint — otherwise the name segment vanishes and the
 * file ends in a bare, confusing trailing underscore before ".png".
 */
export function kneeboardFilename(callsign: string, targetName: string, targetSteerpoint?: number): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9\-_]/g, '_').replace(/_+/g, '_');
  const target = targetName.trim() || (targetSteerpoint != null ? `STPT${targetSteerpoint}` : 'TARGET');
  return `${safe(callsign)}_${safe(target)}.png`;
}
