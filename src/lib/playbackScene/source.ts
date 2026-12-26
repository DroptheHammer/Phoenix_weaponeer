/**
 * The one file that knows the playback library's sampling names
 * (src/lib/playback: sampleJet, sampleBomb, fragCloudAt, retime,
 * playbackBounds). The scene draws through this adapter only, so a rename
 * there is fixed here once. Pure: no three.js, no DOM.
 *
 * What it hands the scene:
 * - every frame: a jet's or a bomb's pose, or a frag cloud, at strike time t,
 *   already in three.js axes (x = east, y = up, z = −north) and metres,
 *   written into an object the caller keeps, so nothing is allocated at 60 fps;
 * - once per open: each jet's planned path as a flat Float32Array of xyz
 *   with the planner's phase of each stretch (for the colour code), its
 *   bomb's whole fall, the sizes their buffers need at any delay,
 *   each jet's target point and seat, the distinct targets (one mark per
 *   target, however many jets share it), each jet's action points and its IP
 *   and egress labels with the planner's words (on the drawn line), its
 *   callsign and altitude reference, its weapon's blast radius (the ring where
 *   its bomb lands), the strike window, the box the terrain is
 *   built from, the lead's attack axis (for the home camera), the frame
 *   (what Home frames is homeBox in homeView.ts, from the poses), and the
 *   threat domes the planner may see (made by domes.ts and handed in whole);
 * - each jet's moments on the strike clock: in the picture from, first
 *   action, release, impact, hidden after.
 *
 * Always the DISPLAY layer: corners rounded in time, the lead-in before the
 * IP, the formation slot. That is the layer for cameras; the plan layer (the
 * card's lines) is for tests and printed numbers.
 *
 * Heights: y is the library's up_m, metres above the LEAD target's planned
 * elevation (not above sea level). The terrain uses the same datum, so the
 * ground at the lead's target is y = 0 and the bomb lands on it.
 */

import {
  FT_TO_M, PHASES, burstSpecOf, fragCloudAt, newBombState, newFragCloudState, newJetState, playbackBounds, sampleBomb, sampleJet, toLocal, upOf,
  type JetTrack, type LocalFrame, type PlaybackBounds, type PlaybackPhase, type StrikePlayback, type StrikeTiming,
} from '../playback';
import { firstActionTau, labelMoments, markerMoments, type ActionKind } from './actionPoints';
import type { SceneDome } from './domes';
import { groupTargets, type SceneTarget } from './targets';

export type ScenePhase = PlaybackPhase;

/** A jet as the scene draws it, three.js axes, metres and m/s. */
export interface SceneJetPose {
  visible: boolean;
  x: number;
  y: number;
  z: number;
  /** Velocity of the displayed jet: the arrow points along it (meridians converge, so never along the heading number). */
  vx: number;
  vy: number;
  vz: number;
  heading_deg: number;
  pitch_deg: number;
  /** The jet's roll about its velocity, right wing down positive, degrees, not wrapped: what a pilot would hold to fly the drawn track. */
  bank_deg: number;
  /** The load factor the drawn track needs, g. */
  load_g: number;
  phase: ScenePhase;
  /** The numbers the jet's label prints, off the same display sample: height above the jet's own target, above sea level, and true airspeed. */
  agl_ft: number;
  msl_ft: number;
  tas_kt: number;
}

/**
 * An action point as the 3D view draws it: the planner's marker (less the target's) at the moment the
 * jet reaches it, where the drawn jet is then. That spot is a vertex of the planned path (the path has
 * one on every anchor), so the disc sits on the drawn line and the arrow flies through it.
 */
export interface SceneMarker {
  /** `${attack id}:${kind}`: unique across the strike. */
  key: string;
  jet: number;
  kind: ActionKind;
  /** The marker's own lines, the very array the map and the card print. */
  lines: readonly string[];
  /** The jet's first action after the IP. */
  first: boolean;
  /** Strike time the jet reaches it. */
  t_s: number;
  x: number;
  y: number;
  z: number;
}

/** The picture's IP label at the IP and its egress label at the end of the drawn egress leg, placed the same way as the markers. */
export interface SceneLabelPoint {
  key: string;
  jet: number;
  kind: 'ip' | 'egress';
  text: string;
  t_s: number;
  x: number;
  y: number;
  z: number;
}

/** The words of the planner's TGT marker (the attack heading), shown at the jet's target when its bombs land. */
export interface SceneTargetWords {
  key: string;
  lines: readonly string[];
  /** The jet's impact, strike time. */
  t_s: number;
}

/** A ripple's bomb other than the aimed one: when it falls (strike time) and its path, evenly spaced in time, xyz in three.js axes. */
export interface SceneStringBomb {
  release_s: number;
  impact_s: number;
  xyz: Float32Array;
}

export interface SceneBombPose {
  /** Only while falling. */
  visible: boolean;
  stage: 'carried' | 'falling' | 'impacted';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/**
 * A jet's frag cloud as the scene draws it, three.js axes, metres: the sphere the fragments lie on at
 * that moment, from its bombs' impact until the readout's frag window closes. ESTIMATED, as the
 * library's model is.
 */
export interface SceneFragPose {
  /** From impact until the frag window closes; never without frag data. */
  visible: boolean;
  /** The sphere's centre: the impact point, lowered by how far the centre has fallen. */
  x: number;
  y: number;
  z: number;
  radius_m: number;
  /**
   * Height of the cloud's top: the impact point plus the library's top. Not y + radius_m: late in
   * the cloud's life the sphere's centre has fallen below the ground and its top with it, and a tag
   * hung there would sink into the terrain.
   */
  topY: number;
  /** 1 until the last fragment lands, then down to 0 when the window closes. */
  opacity: number;
}

export interface ScenePoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * What the picture needs to know about a jet's weapon where its bomb lands: the radius of the ring drawn there, the
 * weapon's blast radius from the weapon table (null when the row has none: no ring, and the words name the impact only).
 */
export interface SceneImpactInfo {
  ringRadius_ft: number | null;
  ringRadius_m: number | null;
}

/**
 * The ring for a weapon row: its sourced blast radius (burstSpecOf, the very reader the blast warning uses), never the
 * old seed frag radii. It takes no warning rule: the ring is a fact about the weapon, so the picture does not change
 * when the strike's rule is switched.
 */
export function impactInfoOf(weapon: JetTrack['weapon']): SceneImpactInfo {
  const spec = burstSpecOf(weapon);
  return spec ? { ringRadius_ft: spec.radius_ft, ringRadius_m: spec.radius_ft * FT_TO_M } : { ringRadius_ft: null, ringRadius_m: null };
}

export interface SceneSource {
  readonly jetCount: number;
  /** The strike window on the strike clock, s: the clock's range. */
  readonly window: { readonly t0_s: number; readonly t1_s: number };
  /** The playback's local frame (origin = the lead's target): the terrain is laid out through it. */
  readonly frame: LocalFrame;
  /** The box in local ENU metres every jet and bomb stays inside at any delay: the terrain box is built from it. */
  readonly bounds: PlaybackBounds;
  /** The lead's attack axis, a horizontal unit vector (east, north) along the run-in toward its target: the home camera stands behind it. */
  readonly attackAxis: [e: number, n: number];
  /**
   * Jet k's planned path, xyz in three.js axes: the display track from its IP crossing to the end of
   * the drawn egress leg, sampled every path step plus a vertex on every anchor (so the colour
   * changes sit exactly on the planner's points). The run-in before the IP and the flight past the
   * drawn leg are shown by the trail only, as the planner draws neither.
   */
  plannedPath(jet: number): Float32Array;
  /** Per vertex of plannedPath: the PHASES index of the stretch from it to the next (the last repeats the one before). */
  plannedPhase(jet: number): Uint8Array;
  /** Jet k's bomb's whole fall on the display layer, release to impact, xyz in three.js axes (the last point is the target). */
  plannedBomb(jet: number): Float32Array;
  /** Jet k's ripple bombs besides the aimed one; none for a single bomb. */
  stringBombs(jet: number): readonly SceneStringBomb[];
  /** The most vertices plannedPath can have for jet k at any delay (path step at least PATH_STEP_S): its buffers are made this size once. */
  pathCapacity(jet: number): number;
  /** The most points plannedBomb can have for jet k at any delay. */
  bombCapacity(jet: number): number;
  /**
   * How many of plannedBomb(jet)'s points jet k's bomb has reached at strike time t: 0 before the release, 1 at
   * it (the first point is the release point), one more every PATH_STEP_S while it falls (never the last point
   * before the impact: that one is the impact), every point from the impact on. A time that is not a number gives 0.
   * Allocates nothing. The bomb's line covers this many points while the bomb is in the air (bombTrace.ts).
   */
  bombFlown(jet: number, t_s: number): number;
  /** Jet k's target point on the ground, three.js axes. Its bomb's last position. */
  targetOf(jet: number): ScenePoint;
  /** The jet's seat label, '#1'… */
  labelOf(jet: number): string;
  /**
   * Jet k's seat: its place among every member of the strike, flown or not (a skipped #2 leaves the
   * jet flying as #3 at seat 2). Colours, labels and lanes follow the seat, never the jet index.
   */
  seatOf(jet: number): number;
  /** Every member's seat label ('#1'…), in seat order, skipped members included. */
  readonly seatLabels: readonly string[];
  /** The distinct targets, the lead's first: one mark each, however many jets share it. */
  readonly targets: readonly SceneTarget[];
  /** Index into `targets` of jet k's target. */
  targetIndexOf(jet: number): number;
  /** Jet k's callsign, as the planner prints it, if it has one. */
  callsignOf(jet: number): string | undefined;
  /** How the planner prints jet k's altitudes: level runs above sea level, the rest above the target. */
  altRefOf(jet: number): 'AGL' | 'MSL';
  /** Jet k's action points, in picture order (worked out once per source). */
  markers(jet: number): readonly SceneMarker[];
  /** Jet k's IP and egress labels, in picture order (worked out once per source). */
  labelPoints(jet: number): readonly SceneLabelPoint[];
  /** The words of jet k's TGT marker at its impact, or undefined when its picture has none. */
  targetWords(jet: number): SceneTargetWords | undefined;
  /** Jet k at strike time t, written into `out` (returned). Allocates nothing. */
  jetAt(jet: number, t_s: number, out: SceneJetPose): SceneJetPose;
  /** Jet k's bomb at strike time t, written into `out` (returned). Allocates nothing. */
  bombAt(jet: number, t_s: number, out: SceneBombPose): SceneBombPose;
  /** Jet k's frag cloud at strike time t, written into `out` (returned). Allocates nothing. */
  fragAt(jet: number, t_s: number, out: SceneFragPose): SceneFragPose;
  /** Jet k's weapon as the picture of its burst needs it (impactInfoOf; worked out once per source). */
  impactInfo(jet: number): SceneImpactInfo;
  /** Strike time jet k's bombs land: its TOT. */
  impactOf(jet: number): number;
  /** Strike time of jet k's first action after the IP (firstActionTau in actionPoints.ts). */
  firstActionOf(jet: number): number;
  /** Strike time jet k comes into the picture, at the start of its drawn lead-in. */
  visibleFromOf(jet: number): number;
  /** Strike time after which jet k is hidden. */
  hideOf(jet: number): number;
  /** Strike time jet k releases. */
  releaseOf(jet: number): number;
  /**
   * The threat domes the planner may see, made once per open (they do not depend on the times): the very array
   * the source was given, never a copy, so a layer can tell by identity that nothing changed when the times did.
   */
  readonly domes: readonly SceneDome[];
}

/** What a source is given besides the playback and its timing. */
export interface SourceExtras {
  /** The threat domes (domes.ts sceneDomes). Left out: none. */
  domes?: readonly SceneDome[];
}

/** The domes of a source given none: one array for them all, so "no domes" is the same array every time. */
const NO_DOMES: readonly SceneDome[] = [];

export function newSceneJetPose(): SceneJetPose {
  return { visible: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, heading_deg: 0, pitch_deg: 0, bank_deg: 0, load_g: 1, phase: 'leadIn', agl_ft: 0, msl_ft: 0, tas_kt: 0 };
}

export function newSceneBombPose(): SceneBombPose {
  return { visible: false, stage: 'carried', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
}

export function newSceneFragPose(): SceneFragPose {
  return { visible: false, x: 0, y: 0, z: 0, radius_m: 0, topY: 0, opacity: 0 };
}

/** The planned path's sampling step, s of strike time. Fine enough that the drawn line hugs the rounded corners the arrow flies. */
export const PATH_STEP_S = 0.25;
/**
 * The planned path's sampling step while a time over target is being dragged: four times coarser, so
 * every jet's path can be rebuilt on each move of the pointer. The fine step comes back on release.
 * The buffers are sized for the fine step, so the coarse path always fits them.
 */
export const DRAG_PATH_STEP_S = 1;
/** The most anchors a track can have (one per AnchorKind): each adds a vertex to the planned path. */
export const ANCHOR_VERTICES = 11;
/** A sampled path time this close to an anchor's is left out: the anchor's own vertex stands there. */
const ON_ANCHOR_S = 1e-6;

/**
 * The scene's view of one built playback at one timing. Build it once per
 * open (and again if the timing changes): the planned paths are sampled here. The threat domes do not depend on the
 * times: they come in whole, and every source made for one open carries the same array.
 */
export function sceneSourceFrom(pb: StrikePlayback, timing: StrikeTiming, pathStep_s = PATH_STEP_S, extras: SourceExtras = {}): SceneSource {
  // One scratch state per source: every call overwrites it, so nothing is allocated per frame.
  const js = newJetState();
  const bs = newBombState();
  const fs = newFragCloudState();
  const { t0_s, t1_s } = timing.window;

  const jetAt = (jet: number, t_s: number, out: SceneJetPose): SceneJetPose => {
    sampleJet(pb, timing, jet, t_s, 'display', js);
    out.visible = js.visible;
    out.x = js.e_m;
    out.y = js.up_m;
    out.z = -js.n_m;
    out.vx = js.ve_mps;
    out.vy = js.vu_mps;
    out.vz = -js.vn_mps;
    out.heading_deg = js.heading_deg;
    out.pitch_deg = js.pitch_deg;
    out.bank_deg = js.bank_deg;
    out.load_g = js.load_g;
    out.phase = js.phase;
    out.agl_ft = js.agl_ft;
    out.msl_ft = js.msl_ft;
    out.tas_kt = js.tas_kt;
    return out;
  };

  const bombAt = (jet: number, t_s: number, out: SceneBombPose): SceneBombPose => {
    sampleBomb(pb, timing, jet, t_s, 'display', bs);
    // A centred string with an even number has no bomb on the target: nothing is drawn for the aimed one.
    const drops = pb.jets[jet].drops;
    out.visible = bs.visible && (!drops || drops.some((d) => d.aimed));
    out.stage = bs.stage;
    out.x = bs.e_m;
    out.y = bs.up_m;
    out.z = -bs.n_m;
    out.vx = bs.ve_mps;
    out.vy = bs.vu_mps;
    out.vz = -bs.vn_mps;
    return out;
  };

  // The library gives the cloud in feet above the impact point; the scene works in metres.
  const fragAt = (jet: number, t_s: number, out: SceneFragPose): SceneFragPose => {
    fragCloudAt(pb, timing, jet, t_s, fs);
    out.visible = fs.visible;
    out.x = fs.e_m;
    out.y = fs.up_m - fs.centreDrop_ft * FT_TO_M;
    out.z = -fs.n_m;
    out.radius_m = fs.sphereRadius_ft * FT_TO_M;
    out.topY = fs.up_m + fs.top_ft * FT_TO_M;
    out.opacity = fs.opacity;
    return out;
  };

  // The planned paths, once: IP crossing to the end of the drawn egress leg (the stretch the planner
  // draws), never the whole window, so a delay of hours costs nothing. Each anchor gets a vertex of
  // its own, its phase read straight from the plan sample on it: a strike-time round trip
  // ((tau + shift) − shift) can land a hair before the anchor and read the stretch behind it.
  const step = pathStep_s > 0 ? pathStep_s : PATH_STEP_S;
  const pose = newSceneJetPose();
  const paths: Float32Array[] = [], phases: Uint8Array[] = [];
  pb.jets.forEach((j, k) => {
    const tj = timing.jets[k];
    const from = tj.push_s, to = tj.egressEnd_s;
    const anchors = Object.values(j.anchors)
      .map((a) => ({ t: a!.tau_s + tj.shift_s, phase: j.samples.phase[a!.index] }))
      .sort((a, b) => a.t - b.t);
    const xyz: number[] = [], ph: number[] = [];
    let ai = 0;
    const atAnchor = (a: { t: number; phase: number }) => {
      jetAt(k, a.t, pose);
      xyz.push(pose.x, pose.y, pose.z);
      ph.push(a.phase);
    };
    const steps = Math.max(1, Math.ceil((to - from) / step));
    for (let i = 0; i <= steps; i++) {
      const t = i === steps ? to : from + i * step;
      while (ai < anchors.length && anchors[ai].t < t - ON_ANCHOR_S) atAnchor(anchors[ai++]);
      if (ai < anchors.length && Math.abs(anchors[ai].t - t) <= ON_ANCHOR_S) continue;
      jetAt(k, t, pose);
      xyz.push(pose.x, pose.y, pose.z);
      ph.push(PHASES.indexOf(pose.phase));
    }
    while (ai < anchors.length) atAnchor(anchors[ai++]);
    // The last vertex starts no stretch: the plan sample at the end of the leg already says
    // 'extension', so it repeats the stretch before it.
    if (ph.length > 1) ph[ph.length - 1] = ph[ph.length - 2];
    paths.push(Float32Array.from(xyz));
    phases.push(Uint8Array.from(ph));
  });

  // Each bomb's whole fall, once (the slot it leaves from eases out with the timing, so it is rebuilt with the source).
  const bpose = newSceneBombPose();
  const bombs = pb.jets.map((_, k) => {
    const { release_s, impact_s } = timing.jets[k];
    const xyz: number[] = [];
    for (let i = 0; ; i++) {
      const t = release_s + i * PATH_STEP_S;
      if (t >= impact_s - ON_ANCHOR_S) break;
      bombAt(k, t, bpose);
      xyz.push(bpose.x, bpose.y, bpose.z);
    }
    bombAt(k, impact_s, bpose);
    xyz.push(bpose.x, bpose.y, bpose.z);
    return Float32Array.from(xyz);
  });
  const strings = pb.jets.map((j, k): SceneStringBomb[] => (j.drops ?? []).filter((d) => !d.aimed).map((d) => {
    const release_s = timing.jets[k].release_s + d.release_dt_s;
    const impact_s = timing.jets[k].impact_s + d.impact_dt_s;
    const B = d.bomb;
    const n = Math.max(2, Math.ceil((impact_s - release_s) / PATH_STEP_S) + 1);
    const xyz = new Float32Array(n * 3);
    for (let i = 0, at = 0; i < n; i++) {
      const tau = (B.fall_s * i) / (n - 1);
      while (at + 2 < B.n && B.tau_s[at + 1] < tau) at++;
      const f = Math.min(1, Math.max(0, (tau - B.tau_s[at]) / (B.tau_s[at + 1] - B.tau_s[at] || 1)));
      const mix = (a: Float64Array) => a[at] + (a[at + 1] - a[at]) * f;
      xyz.set([mix(B.e_m), mix(B.up_m), -mix(B.n_m)], i * 3);
    }
    return { release_s, impact_s, xyz };
  }));

  // The fall is always sampled at the fine step (a time being dragged coarsens the path, never the fall), so
  // the points the bomb has reached by a given time follow from the release and that step alone.
  const bombFlown = (jet: number, t_s: number): number => {
    const { release_s, impact_s } = timing.jets[jet];
    const drops = pb.jets[jet].drops;
    if (drops && !drops.some((d) => d.aimed)) return 0; // nothing is drawn for the aimed bomb
    if (!(t_s >= release_s)) return 0; // before the release, and a time that is not a number
    const points = bombs[jet].length / 3;
    if (t_s >= impact_s) return points;
    return Math.min(Math.floor((t_s - release_s) / PATH_STEP_S) + 1, points - 1);
  };

  const targets: ScenePoint[] = pb.jets.map((j) => {
    const p = toLocal(pb.frame, j.target.coordinates);
    return { x: p.e_m, y: upOf(pb.frame, j.targetElevation_ft), z: -p.n_m };
  });
  // Seats and targets, once: a member's place in the strike is fixed for the open.
  const seats = pb.jets.map((_, k) => pb.members.findIndex((m) => m.jet === k));
  const seatLabels = pb.members.map((m) => m.label);
  const grouped = groupTargets(targets.map((t, k) => ({ ...t, name: pb.jets[k].target.name })), seats);

  // Each jet's moments on the strike clock, once: the frame code and Home ask for them, never per frame.
  const firstAction_s = pb.jets.map((j, k) => timing.jets[k].shift_s + firstActionTau(j).tau_s);
  const visibleFrom_s = pb.jets.map((j, k) => timing.jets[k].shift_s - j.display.leadIn.capTau_s);

  // The action points and the IP and egress labels, once: each where the drawn jet is at the moment
  // it reaches it, the same jetAt call the planned path's anchor vertex was made with, so each lands
  // exactly on a vertex of the drawn line.
  const markers: SceneMarker[][] = pb.jets.map((j, k) => markerMoments(j).map((m) => {
    const t_s = m.tau_s + timing.jets[k].shift_s;
    jetAt(k, t_s, pose);
    return { key: `${j.id}:${m.kind}`, jet: k, kind: m.kind, lines: m.lines, first: m.first, t_s, x: pose.x, y: pose.y, z: pose.z };
  }));
  const labelPoints: SceneLabelPoint[][] = pb.jets.map((j, k) => labelMoments(j).map((l) => {
    const t_s = l.tau_s + timing.jets[k].shift_s;
    jetAt(k, t_s, pose);
    return { key: `${j.id}:${l.kind}`, jet: k, kind: l.kind, text: l.text, t_s, x: pose.x, y: pose.y, z: pose.z };
  }));
  const targetWords = pb.jets.map((j, k): SceneTargetWords | undefined => {
    const m = j.picture.markers.find((p) => p.kind === 'TGT');
    return m && m.lines.length ? { key: `${j.id}:TGT`, lines: m.lines, t_s: timing.jets[k].impact_s } : undefined;
  });

  const impactInfo = pb.jets.map((j) => impactInfoOf(j.weapon));

  const lead = pb.jets[0];
  const h = ((lead?.attackHeading_deg ?? 0) * Math.PI) / 180;

  return {
    jetCount: pb.jets.length,
    window: { t0_s, t1_s },
    frame: pb.frame,
    bounds: playbackBounds(pb),
    attackAxis: [Math.sin(h), Math.cos(h)],
    plannedPath: (jet) => paths[jet],
    plannedPhase: (jet) => phases[jet],
    plannedBomb: (jet) => bombs[jet],
    pathCapacity: (jet) => Math.ceil(pb.jets[jet].egressEndTau_s / PATH_STEP_S) + 3 + ANCHOR_VERTICES,
    bombCapacity: (jet) => Math.ceil(pb.jets[jet].bomb.fall_s / PATH_STEP_S) + 3,
    bombFlown,
    stringBombs: (jet) => strings[jet],
    targetOf: (jet) => targets[jet],
    labelOf: (jet) => pb.jets[jet].label,
    seatOf: (jet) => seats[jet],
    seatLabels,
    targets: grouped.targets,
    targetIndexOf: (jet) => grouped.targetOfJet[jet],
    callsignOf: (jet) => pb.jets[jet].callsign,
    altRefOf: (jet) => pb.jets[jet].altRef,
    markers: (jet) => markers[jet],
    labelPoints: (jet) => labelPoints[jet],
    targetWords: (jet) => targetWords[jet],
    jetAt,
    bombAt,
    fragAt,
    impactInfo: (jet) => impactInfo[jet],
    impactOf: (jet) => timing.jets[jet].impact_s,
    firstActionOf: (jet) => firstAction_s[jet],
    visibleFromOf: (jet) => visibleFrom_s[jet],
    hideOf: (jet) => timing.jets[jet].hide_s,
    releaseOf: (jet) => timing.jets[jet].release_s,
    domes: extras.domes ?? NO_DOMES,
  };
}
