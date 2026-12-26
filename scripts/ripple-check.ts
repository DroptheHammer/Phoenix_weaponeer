/** Ripple spacing (src/lib/ripple.ts): the numbers that reach a card. */
import {
  RIPPLE_CONTROLS, rippleControlOf, nearestSettable, ripplePulses, stickLengthFromInterval_ft, impactOffsets_ft,
} from '../src/lib/ripple';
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

if (failed) console.log(`${failed} ripple check(s) failed`);
