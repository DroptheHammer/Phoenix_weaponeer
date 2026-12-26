# Ripple spacing (issue 5, proposed for 0.5.0)

Say how far apart a string of bombs lands, give the setting that covers a wanted
length, draw it, and print it on the card.

## Decided (the user, 2026-12-25)

- Every jet in the library that can ripple.
- The first bomb is on the target by default; a switch centres the string.
- The card shows the setting as the jet takes it (`ft` or `ms`).

## Settings per jet

A jet goes into `src/lib/ripple.ts` once its **module's own documents** have been
read. "Guide" means only Chuck's guide has been read so far.

| Jet | Spacing set as | Read |
|---|---|---|
| F-14 | ms; Jester steps by 10; no limit printed | Heatblur manual, guide |
| A-4E-C | 20–200 ms, ×10 switch | the mod's code |
| F-4E | 14 knob positions 50–1000 ms, ×10 switch; pairs with an interval is SALVO | Heatblur manual, guide |
| F-5E | 60, 100 or 140 ms | ED manual, guide |
| F-16C | ft | ED guide, Chuck's |
| F/A-18C | ft; **ms in MAN**; QTY 1–30 | ED guide, Chuck's |
| A-10C II | ft; ripple singles or pairs | ED manual, guide |
| F-15E | ft; bomb-on-target is selectable | guide only |
| AV-8B | ft, keyed in tens | guide only |
| Mirage F1 | nothing found, not built | guide only |

Not modelled: releases of more than two at once (MULT).

## The maths

Vacuum ballistics, no wind. A time-spaced string in level flight is ground speed
× time. In a dive each later release is further on and lower, so the string is
shorter. A distance-spaced string is (releases − 1) × spacing, timed from the
spacing over the ground speed. Lofts: the setting is shown; only a
distance-spaced loft has a length.

`rippleDrops` (`src/lib/ripple.ts`) gives every release: where and when it
leaves and lands. The dots, the card panel, the playback, the frag check and the
low-release warning all read it, so they cannot disagree.

## The jet and the checks

- The playback's jet holds the attack line, in its dive, until the last bomb has
  left, then flies the drawn egress from there (`src/lib/playback/hold.ts`). The
  card and planner map still draw the turn at the first release.
- Blast rule: every bomb is tested at its own place and moment. Spacing rule:
  the frag time runs from the first jet's last bomb to the second's first.
- Time over target is the aimed bomb: the first, or the middle when centred.
- A warning, never an error, when the last release is below the weapon's floor
  or the string runs into the ground.

## Slices

All four are built (0.5.0): maths and settings, every jet but the Mirage F1,
impacts on both maps and the card, playback and frag check. What is left out is
on the roadmap.
