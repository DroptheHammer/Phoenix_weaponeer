/** Ripple spacing (src/lib/ripple.ts): the numbers that reach a card. */
import {
  RIPPLE_CONTROLS, rippleControlOf, nearestSettable, ripplePulses, stickLengthFromInterval_ft, impactOffsets_ft, rippleDrops, stringSpan,
} from '../src/lib/ripple';
import { runAttackChecks } from '../src/lib/attackChecks';
import { intervalForLength_ms } from '../src/lib/rippleSolve';

let failed = 0;
const ok = (name: string, pass: boolean, detail: string) => {
  if (!pass) { failed++; process.exitCode = 1; }
  console.log(`${pass ? '  ok ' : 'FAIL '} ${name}: ${detail}`);
};

const level = { height_ft: 2000, speed_ktas: 400, dive_deg: 0 };
const dive = { height_ft: 3500, speed_ktas: 450, dive_deg: 30 };

// Level: the string is ground speed × time. 6 bombs, 1080 ms: 400 kt × 1.69 × 5.4 s = 3,650.4 ft.
const levelLen = stickLengthFromInterval_ft(level, 6, 1080);
ok('Ripple: a level string is ground speed × time', Math.abs(levelLen - 3650.4) < 1, `${levelLen.toFixed(1)} ft`);

const backMs = intervalForLength_ms(level, 6, 0.6 * 6076.12)!;
ok('Ripple: 0.6 nm level at 400 kt with 6 bombs is 1,080 ms on the F-14', nearestSettable(RIPPLE_CONTROLS.f14, backMs) === 1080, `${backMs.toFixed(1)} ms`);

// Dive: by hand, the second release is 0.5 s on: 30° at 450 kt drops 189.9 ft, so 3,310.1 ft.
const diveLen = stickLengthFromInterval_ft(dive, 2, 500);
const flown = 450 * 1.68781 * 0.5;
ok('Ripple: a dive string is shorter than ground speed × time', diveLen > 0 && diveLen < flown * Math.cos(Math.PI / 6) - 50, `${diveLen.toFixed(1)} ft against ${(flown * 0.866).toFixed(1)} flown`);
const diveBack = intervalForLength_ms(dive, 4, 300)!;
ok('Ripple: the dive interval gives back its length', Math.abs(stickLengthFromInterval_ft(dive, 4, diveBack) - 300) < 0.01, `${diveBack.toFixed(1)} ms`);
ok('Ripple: a length the jet cannot reach before the ground has no interval', intervalForLength_ms(dive, 4, 50_000) === undefined, 'undefined');

ok('Ripple: pairs halve the pulses', ripplePulses(6, true) === 3 && ripplePulses(5, true) === 3 && ripplePulses(6, false) === 6, '3, 3, 6');
ok('Ripple: A-4E-C snaps to its knob and ×10 ranges', [5, 133.4, 204, 5000].map((v) => nearestSettable(RIPPLE_CONTROLS.a4ec, v)).join() === '20,133,200,2000', '20, 133, 200, 2000');
ok('Ripple: first bomb on the target, or the string centred on it',
  impactOffsets_ft(3, 200, false).join() === '0,100,200' && impactOffsets_ft(3, 200, true).join() === '-100,0,100', 'offsets');

ok('Ripple: the F-4E and F-5E take only their knob positions',
  [130, 1400, 20000].map((v) => nearestSettable(RIPPLE_CONTROLS.f4e, v)).join() === '120,1200,10000' && [20, 85, 900].map((v) => nearestSettable(RIPPLE_CONTROLS.f5e, v)).join() === '60,100,140',
  '120, 1200, 10000; 60, 100, 140');
ok('Ripple: the F/A-18C is in feet, and in ms in MAN only',
  rippleControlOf('f18c', 'CCIP')?.unit === 'ft' && rippleControlOf('f18c', 'MAN')?.unit === 'ms' && rippleControlOf('f16c', 'MAN')?.unit === 'ft', 'ft, ms, ft');
ok('Ripple: the AV-8B is keyed in tens of feet; the Mirage F1 has no setting', nearestSettable(RIPPLE_CONTROLS.av8b, 44) === 40 && !rippleControlOf('f1'), '40; none');

// Bomb by bomb. F-14 level, 6 × 1,080 ms at 400 kt: the last lands 3,650 ft and 5.4 s past the first.
const levelProfile = { type: 'level_ccrp', releaseAltitude_ft: 2000, releaseSpeed_ktas: 400 } as never;
const f14 = { releaseMode: 'ripple', releaseQuantity: 6, rippleInterval_ms: 1080, deliveryMode: 'CCIP' } as never;
const drops = rippleDrops(f14, 'f14', levelProfile, 0)!;
ok('Ripple: each level bomb lands as far and as long after the first as it was released',
  drops.length === 6 && Math.abs(drops[5].impact_ft - 3650.4) < 1 && Math.abs(drops[5].impact_dt_s - 5.4) < 1e-9 && Math.abs(drops[5].release_ft - drops[5].impact_ft) < 1e-6,
  `${drops[5].impact_ft.toFixed(1)} ft, ${drops[5].impact_dt_s.toFixed(2)} s`);
const centred = rippleDrops({ ...(f14 as object), rippleCentred: true } as never, 'f14', levelProfile, 0)!;
ok('Ripple: a centred string is as much before the target and the TOT as after',
  Math.abs(centred[0].impact_ft + centred[5].impact_ft) < 1e-6 && Math.abs(stringSpan(centred).head_s - 2.7) < 1e-9 && Math.abs(stringSpan(centred).tail_s - 2.7) < 1e-9,
  `${centred[0].impact_ft.toFixed(0)} to ${centred[5].impact_ft.toFixed(0)} ft`);
const diveDrops = rippleDrops(f14, 'f14', { type: 'dive_ccip', releaseAltitude_ft: 3500, releaseSpeed_ktas: 450, diveAngle_deg: 30 } as never, 0)!;
ok('Ripple: the dive drops span the same length as the card says, each falling less than it flew',
  Math.abs(diveDrops[5].impact_ft - stickLengthFromInterval_ft(dive, 6, 1080)) < 1e-6 && diveDrops[5].impact_dt_s < diveDrops[5].release_dt_s,
  `${diveDrops[5].impact_ft.toFixed(0)} ft, lands ${diveDrops[5].impact_dt_s.toFixed(2)} s after, released ${diveDrops[5].release_dt_s.toFixed(2)} s after`);

// A long dive ripple leaves its later bombs low: warned, never an error.
const warnAt = (release_ft: number, interval: number, count: number) => runAttackChecks({
  profileType: 'dive_ccip',
  profile: { type: 'dive_ccip', releaseAltitude_ft: release_ft, releaseSpeed_ktas: 450, diveAngle_deg: 45 } as never,
  weapon: { id: 'x', name: 'Mk-82', category: 'bomb', frag_min_safe_alt_ft: 3000 } as never,
  ripple: rippleDrops({ releaseMode: 'ripple', releaseQuantity: count, rippleInterval_ms: interval } as never, 'f14',
    { type: 'dive_ccip', releaseAltitude_ft: release_ft, releaseSpeed_ktas: 450, diveAngle_deg: 45 } as never, 0),
}).filter((c) => c.text.includes('ipple') || c.text.includes('Last bomb'));
ok('Ripple: a dive ripple warns when its last bomb is below min safe, or past the ground; a short one does not',
  warnAt(6500, 1120, 2).length === 0 && warnAt(6500, 1120, 8)[0]?.text === 'Last bomb leaves at about 2,300 ft AGL, below the 3,000 ft min safe'
    && warnAt(6500, 1120, 12)[0]?.text.startsWith('Ripple runs into the ground') && [...warnAt(6500, 1120, 8), ...warnAt(6500, 1120, 12)].every((c) => c.level === 'warn'),
  warnAt(6500, 1120, 8).map((c) => c.text).join() || 'none');

if (failed) console.log(`${failed} ripple check(s) failed`);
