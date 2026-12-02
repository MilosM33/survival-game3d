# Stranded (working title)

A stylised first-person survival game built with Three.js. Your plane goes down
over the ocean. You wake on an empty island, scavenge the wreck, find water,
make camp, survive the nights, build a raft, sail to a second island, power a
radio tower, call for help and signal the rescue helicopter.

A full playthrough is tuned for roughly **3 hours** (about 7 in-game days).

All art and sound are generated in code: models are built from parametric
shapes (rounded boxes, lathed and lumped forms, leaf strips) with vertex colours
and smooth shading, sounds are synthesised with WebAudio. There are no
third-party asset files.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build into dist/
npm run preview    # serve the production build
npm test           # unit tests (vitest)
npm run typecheck
```

Click the game to capture the mouse. Progress saves automatically when you
sleep, and you can save from the pause menu. "Continue" on the title screen
loads the last save (stored in the browser's localStorage).

## Controls

| Key | Action |
| --- | --- |
| WASD / Shift / Space | Move / sprint / jump |
| Mouse | Look |
| Left click | Use, hit or eat the held item |
| E | Interact (pick up, open, talk to the radio, board) |
| F | Secondary action (add fuel, fill a container) |
| 1-6 or mouse wheel | Hotbar |
| Tab | Inventory and crafting |
| J / M | Journal / map |
| Esc | Pause |
| Building | Left click place, R rotate, right click cancel |
| Raft | W/S paddle, A/D steer, Space sail, R repair, E step ashore |

During the crash intro, hold Space to brace (you land with more health) or hold
Esc to skip.

## Story and objectives

1. **Check the wreck**: search the fuselage, cockpit, suitcases and debris.
2. **Salvage** a knife, bottle and rope; read the pilot's logbook.
3. **Find water** at the inland pond and boil it at a campfire.
4. **Survive the first night**: fire, shelter, food.
5. **Sleep** in a lean-to or shelter (sets your respawn point and saves).
6. **Make tools** at a workbench: stone axe, spear, torch, containers.
7. **Climb the lookout**: spot the radio tower on the island to the north. This unlocks the raft plan.
8. **Build the raft** in four stages at the cove slipway (slipway, hull, deck, mast and sail).
9. **Cross the strait**: paddle or sail (the wind favours the crossing from 08:00 to 16:00), ride out the squall and keep the shark off.
10. **Reach the tower**: follow the old trail past the outpost.
11. **Restore power**: find fuel, the fuse (behind the cave gate, needs a torch and the cave key) and fix the antenna.
12. **Make the call** on 121.5 MHz (written on a card in the cockpit).
13. **Light the signal fire** by the helipad before 06:00.
14. **Board the helicopter**.

The journal (J) keeps found notes, tips and the current objective. The compass
shows a marker towards the current goal.

## Survival systems

- Health, hunger, thirst, warmth and stamina. Thirst drops fastest; raw water
  and raw meat can make you sick.
- Day and night cycle: 1 real second = 1 in-game minute, so a day is 24 minutes.
  The game starts on day 1 at 14:00.
- Rain on roughly one day in five. Rain puts out unsheltered fires, fills rain
  collectors and makes you wet (cold).
- Gathering: trees, palms, bushes, berries, grass, bamboo, aloe, rocks and scrap,
  each needing the right tool tier.
- Crafting by hand, at a campfire and at a workbench; structures include a
  campfire, lean-to, shelter, workbench, rain collector, storage box and
  signal fire.

## Graphics

- Bloom, tone mapping, anti-aliasing and a colour grade run as a post-processing
  chain (`src/render/postfx.ts`). It can be switched off in Settings on slow machines.
- The ocean shader reads a baked terrain height map, so shallows turn turquoise
  and foam rolls onto every beach. It reflects the sky and glitters under the sun.
- Models are mid to high poly: smooth-shaded, bevelled edges, dense round
  shapes. Each instanced model also has a light stand-in. The island you are
  not on switches to the stand-ins and drops its small decoration, and
  "Model detail: Low" in Settings uses the stand-ins everywhere.
- Clouds drift with the wind, and trees, palms, grass and flowers sway
  (more in a storm).
- Terrain is a dense smooth mesh (2.5 m grid) coloured by height and slope (wet and dry sand, meadow and forest patches, rock),
  with ferns, flowers and pebbles scattered as decoration.

## Defaults chosen for open design questions

These were not settled in the design documents, so the mechanics spec's
defaults were used. Each is easy to change.

- **Other people**: you are the only survivor and there are no hostile people.
  The story is told through notes (pilot, fisherman, outpost crew, radio operator).
- **Predators**: feral dog packs at night (timid on the first night, kept off by
  fire and a lit torch, scattered by a flare), boars by day that charge when hit,
  and a shark during the crossing. Crabs are harmless food.
- **Death and respawn**: you wake at your last bed (or the crash beach) with
  vitals reset to about half. Tools and quest items stay with you; everything
  else is dropped in a bag where you died. Dying at sea leaves the bag on the
  crash beach.
- **Raft breaking**: if the raft's health hits zero at sea it breaks, you wash
  up on the home beach and the raft must be rebuilt from stage 1. Return trips
  between islands are allowed.
- **Radio**: the right frequency is 121.5 MHz; after three wrong tries the
  journal gets a hint.
- **Rescue timing**: the helicopter arrives at 06:00 the morning after the call.
  It needs a burning signal fire within 28 m of the helipad (or a flare). If you
  miss it, it comes back the next morning.

## Code layout

```
src/
  main.ts            entry point
  core/              input, noise
  audio/             synthesised sound effects and ambience
  player/            first-person controller and collision
  render/            post-processing
  world/             terrain, water, sky, procedural models, entities, world population
  game/              game loop and states, items/recipes, inventory, stats,
                     structures, animals, weather, raft, radio tower and helicopter,
                     quests, notes, held-item view model
  intro/             crash cutscene
  ui/                HTML overlay UI and styles
tests/               unit tests for inventory, stats and content tables
scripts/             headless Playwright checks (smoke test, full playthrough, ending, tour and model gallery screenshots)
```

The terrain is an analytic height function (noise, island ellipses, flattened
story spots) shared by rendering and collision, so there is no physics engine.
The ocean's wave function runs on both the CPU (raft bobbing, swimming) and in
the vertex shader so they always match.

### Headless checks

With `npm run dev` running, `node scripts/playthrough.cjs` drives a full run
from the wreck to the helicopter through the game's debug hooks
(`window.__stranded.debug`). `scripts/tour.cjs` takes screenshots into
`screenshots/`.
