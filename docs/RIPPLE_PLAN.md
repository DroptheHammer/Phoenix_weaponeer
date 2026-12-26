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
shorter. A distance-spaced string is (releases − 1) × spacing. Lofts: the setting
is shown, no length.

## Slices

1. Maths, the first settings, panel fields, card lines. **Done.**
2. The other jets. **Done**, except the Mirage F1 and releases of more than two.
3. Impact dots on the attack editor's map, redrawn as the timing changes, with a
   button that zooms to them. **Done.** Still to do: the planner map and the card
   picture.
4. Playback showing every bomb, and the frag check allowing for the string
   (both assume one bomb today, at TOT).
