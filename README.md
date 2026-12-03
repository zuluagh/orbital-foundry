# Orbital Foundry

A low-poly 3D incremental space-mining game that runs in the browser. You start by hand-mining metal on a small
faceted planet. From there you automate 22 resources, launch rockets to 13 destinations and wake the monuments of an
alien derelict. Then you wrap the Sun in a Dyson Sphere, reach for 64 real nearby stars, and ascend to start over
stronger.

It is a static site: three files, no build step at runtime and no server code. Three.js r170 is loaded from the
jsDelivr CDN through an import map.

## Features

- **A living planet.** Every machine you buy pops onto the low-poly Earth with an elastic bounce, a dust burst and
  sparkles, then idles: drills spin, pumps nod, kilns smoke. Machines that are switched off dim and stop. Machines
  short of inputs slow down and flicker. Floating "+12 Metal" popups show what each machine makes.
- **22 resources in 4 groups:** Earth, Inner System, Outer System, Power & Special. Each one has a storage cap that
  you raise with Storage Upgrades. The silos at your HQ grow to match.
- **5 machine tiers per resource.** Higher tiers are bigger and busier, with their own accents: plain, then yellow,
  cyan glow, plasma magenta, and gold with a white-hot core.
- **Power grid with inputs.** Combustion engines, solar arrays, methane turbines, fission, magma dynamos and fusion.
  Batteries store energy. When energy runs short, every machine that uses it slows down.
- **Industry:** rocket fuel plants, plasma heaters and tanks, meteorite printers in orbit, and antimatter colliders.
- **Rockets and the solar system.** You build a rocket on the pad stage by stage and fly it in a launch cinematic
  to any of 13 destinations: Moon, Mercury, Venus, Mars, the Asteroid Belt, the Relic Station, Jupiter, Saturn,
  Uranus, Neptune, Pluto, the Kuiper Belt and Helios Command. Unexplored worlds stay grey with a "?" beacon until
  you land, then they colour in. Off-world mining rigs get their own models: lunar rovers, Venus cloud platforms,
  Martian drills, belt prospectors, Jovian gas scoops, Saturn ring skimmers and Pluto ice cutters.
- **Relic Station monuments.** Nine monuments over three floors. The first floor is built, then activated. Each
  monument unlocks new tiers, resources or the interstellar age.
- **Helios Command.** Plasma, Matter Synthesis (turn energy into any resource, with optional auto-synthesis) and
  Dyson research.
- **Dyson megastructures.** Segments fly to the Sun and snap into Rings, Swarms and finally a faceted golden Sphere.
  The Sphere wins the run.
- **Interstellar.**
  - Radar dishes on Earth set your detection range.
  - The starship is assembled at the Star Gate, then you buy five classes of warship.
  - The galaxy map shows 64 real nearby stars held by five factions, plus one silent unknown.
  - You can travel to stars, spy on them, invade them, or absorb them peacefully once a faction likes you enough.
- **Ascension.** Rebirth for Dark Matter. Spend it on faction upgrades, which raise that faction's opinion of you,
  and on Dark Resonance. Respecs are available.
- **141 achievement brackets x 5 tiers**, with ranks, statistics and an objective tracker with 28 steps.
- **Settings:** 5 number notations, 10 colour themes, autosave interval, sound, bloom, shadows, reduced motion,
  export/import as text or file, and hard reset.
- **Responsive glass HUD** for 1920 down to 1280x720, and a phone layout with a bottom rail.

## How to play

| Step | What to do |
|---|---|
| 1. Mine by hand | Click **MINE / DIG / CHOP** in the Resources panel (Space mines Metal) until you can afford a Pick Rig. |
| 2. Automate | Open **Build** (key 1). Buy producers for each resource; a Field Kit makes Science. |
| 3. Research | **Tech** panel: Storage Logistics (storage upgrades), Combustion (energy), Automation (Tier II), Rocketry... |
| 4. Keep the power on | Tier II+ machines use Energy. Watch the Energy rate; add engines/solar, later turbines, reactors and batteries. |
| 5. Raise the caps | The small silo button (with its level badge) next to every resource is its Storage Upgrade. Any cost above your cap needs one. |
| 6. Fly | Build the Launch Pad and a Chemical Plant, assemble a rocket, fuel it and pick a destination in **Launch**. Each world unlocks new resources or bonuses. |
| 7. Wake the relics | At the Relic Station, the **Relics** panel builds the monuments: Uranium, Lava and Tier III-IV machines, then Floor 2 and the Star Gate. |
| 8. Harness the Sun | Reach Helios Command and restore its three modules. Research Plasma, Matter Synthesis and Dyson Rings, then build segments, a Ring, a Swarm and finally a Sphere. |
| 9. Go interstellar | **Stars** panel: radar range, starship parts, warships; select stars on the galaxy map (G) to travel, spy, invade or absorb. |
| 10. Ascend | **Ascend** panel: rebirth for Dark Matter and buy permanent faction upgrades. |

**Controls**

- Mouse or touch: drag to orbit the camera; scroll or pinch to zoom. In the galaxy view, click a star to select it.
- 1-9 and 0 open the panels in rail order, G toggles the galaxy view, M mutes, Space mines Metal, Esc closes a panel or dialog.
- Buy x1 / x10 / MAX in the Build panel; families have on/off switches; the bin button decommissions machines (after research).
- The view menu at the top right jumps to any explored body, the whole system or the galaxy.

Progress autosaves to `localStorage` (every 30 s by default, and when you leave the page). On return, up to 4 hours of
offline time is simulated and summarised.

## Deploy to GitHub Pages

1. Push `index.html`, `style.css` and `game.js` to the root of a GitHub repository. The `dev/` folder is optional:
   the game never loads anything from it.
2. In **Settings -> Pages**, choose **Deploy from a branch**, pick your branch and the `/ (root)` folder, then save.
3. Open `https://<user>.github.io/<repo>/`.

All paths are relative, so the game works from any static host or subfolder. To test locally, serve the folder
(for example `python -m http.server`), because ES modules do not load from `file://`.

## Development (optional)

`game.js` is generated: `dev/build.py` concatenates `dev/parts/*.js` into ONE ES module (shared scope) and runs
`node --check` on it. `dev/CONTRACT.md` is the API contract between the parts.

| File | Contents |
|---|---|
| `00_core.js` | Imports, utilities, number formatting, event bus, tweens, popIn/boing, FX particles, DOM helpers |
| `01_data.js` | All content tables: resources, buildings, research, places, monuments, Dyson, stars, factions, upgrades, achievements, goals |
| `02_economy.js` | Settings, game state `G`, every rule (production with input starvation, storage, research, exploration, monuments, Dyson, interstellar, ascension, save/load/export) |
| `10_world.js` | Earth, Moon, Sun, planets, belts, Relic Station, Helios Command, camera and views, galaxy scene |
| `20_machines.js` | Every Earth/orbit machine (5 tiers per family, instanced), HQ and silos, popups |
| `25_space.js` | Launch pad, rocket and launch cinematic, off-world machines, monuments, Helios modules, Dyson, Solar/Helios/Relics panels |
| `27_interstellar.js` | Radar dishes, starship dock, fleet, galaxy map markers and animations, Stars and Ascend panels |
| `30_hud.js` | HUD shell, Build/Tech/Awards/Stats/Config/Help panels, toasts, popups, modals, themes, synth sounds |
| `95_test.js` | End-to-end test (`?test=1`) |
| `99_main.js` | Boot, main loop, demo presets, `window.OF` |

```
python dev/build.py                                                    # rebuild game.js (+ node --check)
python dev/build.py --out dev/sandbox/x --real world,hud               # sandbox build; other parts become stubs
PYTHONIOENCODING=utf-8 python dev/shot.py "index.html?demo=mid&sim=3" out.png [--w 1280 --h 720]   # headless screenshot
PYTHONIOENCODING=utf-8 python dev/shot.py "index.html?test=1" --dom --budget 60000                 # tests -> "TESTS n/n PASS"
sh dev/tools/run_bot.sh 30                                             # Node balance bot: milestone times
```

The end-to-end test drives a whole run through the real economy: gathering, every machine tier, storage, research,
all 13 destinations through the launch cinematic, all 9 monuments, Helios, synthesis, Ring/Swarm/Sphere, comms,
starship, warships, travel/spy/invade/absorb, Ascension, respec, export/import and settings. Along the way it checks
the 3D side effects: models, monuments, Dyson visuals, fleet, popups, FX, and that the late-game draw calls stay
under 1000.

The balance bot plays greedily. It saves for its next goal, keeps an energy margin and feeds its generators. Its
current milestones are: Moon 0.25 h, Relic Station 0.64 h, Helios Command 2.4 h, first Dyson Ring 7.7 h, Dyson
Sphere 15.3 h.

### Debug URL parameters

| Parameter | Effect |
|---|---|
| `?demo=early\|mid\|late\|galaxy\|ascended` | Load a preset game state. Nothing is saved. |
| `?sim=<seconds>` | Simulate synchronously at boot (needed for headless screenshots). |
| `?view=earth\|base\|system\|galaxy\|<body>` | Camera preset (moon, sun, mars, saturn, station, helios, ...). |
| `?tab=<id>` | Open a panel at boot: build research solar helios monuments interstellar stargaze achievements stats settings help. |
| `?speed=<x>` | Time multiplier. |
| `?reset` / `?nosave` | Wipe the save / never save. |
| `?test=1` | Run the end-to-end test (fresh state, never saved). |
| `?hud=toasts,victory,confirm,denied,brown,views,tip,restip,clicks` | Sample HUD states; `clicks` runs a scripted click-through. |
| `?mgallery=1..4`, `?mstat=1`, `?mtest=<s>` | Machine gallery / draw-call log / machine self-test. |
| `?autolaunch=<place>`, `?spview=pad\|rocket\|<body>`, `?spmon=1\|2`, `?sptest=1`, `?spinfo` | Space: launch now, lock camera, force monument states, scripted events, counts. |
| `?itest=travel\|spy\|spyfail\|invade\|invadefail\|absorb\|comm\|part\|ship\|rebirth\|select`, `?isel=<starId>` | Interstellar animations / preselect a star. |
| `?wstats`, `?wreveal=<body>`, `?lon=<deg>`, `?nospin`, `?noclouds` | World: draw calls, replay a reveal, planet longitude, no spin, no clouds. |

The debug handle is `window.OF` in the browser console. For example, `OF.cheat(2)` raises every storage level by
two and fills every resource, and `OF.demo('late')` loads a preset.
