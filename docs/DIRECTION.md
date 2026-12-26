# Art and experience direction

**Units:** island radius 10, villager height 0.22, Y up. Tune all values by eye.

## 1. Beats
The clock starts at first input, not page load. The sun follows the cursor with 180ms lag. Light radius is 3.2. Ground unlit for 6s falls into local night.

- **Before input:** pre-dawn, one campfire, 12 sleepers. Title visible.
- **0–3s:** warm disc blooms under the cursor. Nearest villager wakes, looks up, waves. Title fades.
- **3–12:** everyone lit wakes in a ripple. Grass rises where light rests (0.8s dwell).
- **12–30:** crops at 2s dwell, first house at 4s. Houses unfold wall, wall, roof, puff of dust.
- **30–60:** villagers carry clay along the visitor's path; it becomes road. Abandoned areas light amber windows and campfires.
- **60–105:** settlements join. Temple rises at the longest-lit spot.
- **105–135:** global dusk. Villagers carry unlit lanterns to the roads.
- **135–150:** night. Sun shrinks to a candle-sized glow. Music thins.
- **150–153:** one second of silence, then one lantern lights at the path's first point.
- **153–166:** lanterns ignite in the order drawn. Camera rises.
- **166–174:** overhead hold, full drawing glowing. "We remembered every step."
- **174–180:** lanterns lift 0.6, bob, settle. Buttons appear. Play continues freely.

**Path:** smooth, resample every 0.35, merge parallel strokes closer than 0.3, cap 2,400 points. Dwell controls width and brightness. Never replace it with a prettier shape.

**Panic:** over 14 units/s for 0.5s. Villagers scatter, drop hats, hide; recover in 3s. Nothing dies.
**Dancing:** 1.5 turns within 4s. Villagers ring the centre, matching direction.
**Never moves:** at 20s villagers look at the horizon; at 60s they build an empty chair. At 150s they place lanterns around it: "We kept a place for you." First input starts the normal clock.
**Only scribbles:** few houses, many shelters. The reveal shows the honest knot: "We remembered every step. It took all of us."
**Leaves early:** save every 5s and on page hide. No exit prompt.
**Touch:** drag is sun; lifting the finger sets it over 4s.

**Return:** one real hour equals one island year.
- Under 10 min: unchanged.
- 1h: moss, extra houses.
- 1 day: towers; oldest third ruined.
- 1 week+: forested ruins, new town, clay monument with the old path inlaid in gold.

Start close on the monument (or old road) for 4s, pull back, then play. Without a saved path, treat as new.

## 2. Look

| | Sky top / horizon | Sea | Ground | Shadow | Light |
|---|---|---|---|---|---|
| Day | #8FC7C9 / #F7E3BF | #4E9A9B | #A9B665 | #6C6A8E | #FFE2A6 |
| Dusk | #5B4B7A / #F0916A | #3D5A78 | #8C7F5E | #43375F | #FF9E5E |
| Night | #101A33 / #27375C | #12243D | #36465A | #0C1226 | #7F9BD1 |
| Reveal | #070B1A / #16203D | #081226 | #1C2438 | #050816 | #FFC466 |

Accents: clay #C9704A, cream #F3E6CF, roof #B5483A, straw #E2B65A, leaf #5E8552, window #FFB347, lantern core #FFF0C2.

**Cursor sun:** soft-edged spotlight 7 above the cursor, offset (2, 0, 2) so shadows show. Intensity mood: day 100%, dusk 65%, night 20%, reveal 0%. Fill: hemisphere light 45 / 30 / 14 / 8%. Night adds moonlight at 12%, 35° elevation, from back left. Only the sun casts shadows; windows and lanterns are emissive plus halo sprites, not real lights. ACES tone mapping, gentle bloom, vignette under 15%.

| | FOV | Elevation | Distance |
|---|---|---|---|
| Desktop play | 28° | 38° | 34 |
| Portrait play | 36° | 50° | 44 |
| Desktop reveal | 28° | 88° | 48 |
| Portrait reveal | 36° | 88° | fit path to 86% width |

Play: drift ±1.5° over 40s, cursor parallax up to 0.6 units; no user orbit. Open at 85% distance and ease out by 30s. Reveal: one 13s ease-in-out rise, no cuts, with 8° of roll-free yaw finishing by 160s.

## 3. Shape language
Everything looks pressed by thumbs or folded from card.

- **Island:** noisy flattened disc, stacked 5-layer paper cliffs with cream edges, three low hills, foam as torn-paper rings.
- **Trees:** bent tapered trunk; 2–3 squashed low-poly blobs, or stacked folded cones.
- **Houses:** rounded box leaning 2–4°, oversized folded roof with visible thickness, thumbprint door, one window.
- **Temple:** three uneven round steps, seven fat columns, open roof with a gold disc facing up.
- **People:** clay teardrop, ball head, two-dot eyes, folded paper hat, stick arms. Hop; no walk cycle.
- **Lanterns:** six-sided paper barrel, dark cap, glowing core.

**Cheap signs and cures:**
- Perfect primitives: jitter vertices 2–4%, bevel edges, seed every rotation and scale.
- Plastic shine: roughness 0.9+, generated paper-fibre and fingerprint bump.
- Uniform colour: vary hue ±3°, lightness ±6%.
- Popping: overshoot scale 0→1.08→1, staggered.
- Floating objects: sink bases 0.03, add contact shadows.
- Even scatter: cluster, leave clearings.
- Smooth motion: update villager poses at 12fps; keep camera and sun smooth.

## 4. Type and interface
Serif: `"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`. Controls: `system-ui,sans-serif`.

- Title: centre, lower third; 56px desktop, 34px phone.
- Chronicle: one italic line, bottom centre, 20/17px, max 44ch, cream with soft dark shadow. Hold 5s, minimum 7s between lines, no repeats.
- Sound toggle: top right, 44px target. No other chrome. Respect safe areas.

**Text:** "They think you're the sun" / "Move slowly. They're new." / touch: "Drag slowly. They're new." / "Sound on" / "Sound off" / "We remembered every step." / "Keep shining" / "Save the drawing" / "Begin a new island" / confirm: "This island will be forgotten. Begin again?" "Begin again" "Stay" / return: "You came back." / no WebGL: "This island needs WebGL to wake up."

## 5. Chronicle
Fire only after the measured event. {place} is a named landmark actually lit.

**First light**
1. The sun arrived. We were not dressed.
2. It moved. We have agreed it is alive.
3. Someone waved. It is too early to say who started it.
4. Day one. Bright, with opinions.
5. We had a speech prepared. We squinted instead.

**Lingering**
6. It stayed at {place} for {n} seconds. We built a calendar.
7. It likes {place}. Rents have risen.
8. The grass took this personally.
9. It rested here. So did we.
10. Warmth at {place}. A committee is enjoying it.
11. It looked at the wheat. The wheat stood straighter.
12. {n} seconds of light. A child called it summer.

**Growth**
13. House number {n}. The door is nearly a rectangle.
14. We paved where it walked. It seemed polite.
15. The road bends because the sun did.
16. A temple. The roof is open, for obvious reasons.
17. {place} has a second house. It is now a city.

**Darkness**
18. It left {place}. We lit a window, just in case.
19. Dark at {place}. We told stories about noon.
20. The fire is a small sun. We haven't told the big one.
21. {place} has waited {n} seconds. Nobody is counting.
22. It is elsewhere. Elsewhere must be lovely.
23. Night came. We left the door open.

**Fast**
24. It ran. We ran. Nobody knows from what.
25. Three days passed in one second. Bread is confused.
26. Hats were lost.
27. We have invented the word "whoosh". And hiding.
28. It slowed down. We forgave it immediately.

**Circling**
29. It went round. We went round. This is religion now.
30. {n} circles. The elders are dizzy and happy.
31. It turned the other way. So did the dance.
32. Nobody taught us this. You were there.
33. The dance ended. Someone is still spinning.

**Stillness, after movement**
34. It has stopped. We are being very normal.
35. The sun is thinking. We lowered our voices.
36. Still there. Still warm. Still ours.

**No input**
37. No sun yet. We made a chair.
38. The horizon is empty. We dusted it.

**Lantern-lighting**
39. It grows late. Bring the lanterns to the roads.
40. Start where it started.

**Return**
41. You were gone {n} of our years. We kept your place.
42. The old houses fell down. The road did not.
43. Some said you were a story. They owe us bread.
44. We carved your path. The corners were difficult.
45. It is back. Look casual.

Line 42 needs ruins, 43 needs 1 day away, 44 needs the monument.

## 6. Sound
Starts only from a tap or key press on the toggle; persist the choice. D major pentatonic (D E F# A B), 72 BPM, quantised to eighths. Master at −14dB with 2.2s generated reverb.

- **Sun drone:** D2+A2 triangles, lowpass 300→900Hz following brightness.
- **Growth kalimba:** sine plus 3× partial at 15%, 2ms attack, 500ms decay. Pitch rises with nearby growth.
- **Building:** 60ms bandpassed noise tap at 700Hz.
- **Villagers:** triangle 500–800Hz, 80ms, upward glide; waking and waving.
- **Night:** 180Hz filtered-noise fire crackle, soft sine D4.
- **Panic:** six fast woodblocks at 900Hz; drone ducks 6dB.
- **Dance:** hand drum, sine 110→55Hz, beats 1 and 3; kalimba loops, 72→96 BPM.
- **Reveal:** at 150s everything stops for 1s. One D5 bell (sine plus 2.76× partial, 3s decay). Each lantern group then plays a note, pitched by its height on the drawing. At 166s: D–A–E–F# pad, 4s attack, and a low D1.

## 7. Reduced motion and priorities
**Reduced motion:** no drift, parallax, bobbing or bloom pulses. Growth fades over 600ms. Panic is a crouch; dancing is standing in a ring and swaying once. Reveal is a 1.5s crossfade to overhead, then lanterns brighten in eight steps in path order. Same story and text.

**The five that matter most:**
1. The first villager waves within three seconds.
2. The roads never explain themselves before 150s.
3. One silent second, then one lantern.
4. The drawing is unmistakably theirs, ignited in drawing order.
5. The return monument proves the island really kept it.

Cut anything else before these.
