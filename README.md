# Pipedream

Fly through a generative pen-and-ink machine in 3D. Every seed builds a new world of turned columns, tubes with couplings and ribbing, bead chains, cables that loop and curl, starbursts, valves, blocks, tassels, cones and flowing lines, plus eyes on stalks that turn to watch you. Draw it like ink on paper (outlines, cross-hatching, fog and paper grain), or switch to a solid look with real brass, copper, chrome, painted enamel, rubber or bone.

Inspired by art by **Shaun Ford**, who made the original pen-and-ink drawing of connected pipes and strange objects that this app grew from. Created with help from Claude AI.

## Use

- **Glide** (the default) carries you on a loop through the machine; drag to look around.
- **Fly**: W A S D or the arrow keys move you, Space and C move up and down, Shift goes faster, and G switches between Glide and Fly. The mouse wheel moves you forward or back.
- **Ride**: press **Ride** in the top bar (or R) to travel along with a glowing pulse, on a creature's back or behind a marble. Pick which under **Ride on** in Flight, drag to look around, press R for the next ride, and G or **Get off** to stop.
- **Explore**: press X, or **Explore it** in the Fractal section, and the camera finds its own way through the fractal world and back past the machine.
- **Rube Goldberg**: press the Rube Goldberg button (or P), then drag the string's red ring down, or push the ball. Each step sets off the next, forever, or until you press **Finish**: then the ball heads for a grand finale with a trophy, fireworks and confetti. The camera follows the action: drag to look round it, scroll or pinch to zoom, R to ride behind the ball, WASD to fly off on your own and G to come back.
- **Touch**: drag to look, pinch to fly forward or back, slide two fingers to move sideways or up, and double-tap to switch between Glide and Fly.
- **Random** makes a new machine; **New machine** changes only the seed.
- **Machine**: seed, devices, eyes, columns, world size, quirky objects (how many of the devices are funny ones), small parts (little knobs, bolted brackets, spiky puffballs and tiny bulbs that fill the gaps), theme (Mixed areas, Workshop, Kitchen, Clock tower, Greenhouse, Underwater, Toy box, Space station or Fractal), Endless world (the machine keeps building ahead of you), and "Confirm changes before applying" (changes that rebuild the machine wait for **Apply** or Enter).
- **Plumbing**: marble runs (a lift carries marbles up, and they roll down clear tubes into cups), pipe size, ribbing, couplings, pipe gadgets (gauges with twitching needles, turning handwheels, junction boxes and dripping taps), cables, curl, flowing lines.
- **Ink & paper**: paper, ink, iris and vein colours, outline, hatching, hatch fineness, fog, grain, vignette.
- **Material**: the look (Solid, the default; Ink; or Solid + ink outlines), materials (Brass & copper, Steel & chrome, Painted enamel, Ivory & bone), backdrop, shine, brightness and lighting (Studio, Night where the bulbs and pulses light their surroundings, Day sky, Underwater or Space). These change live, without rebuilding.
- **Fractal**: the **Fractal world** switch surrounds the machine with an endless fractal you can fly into. Choose its shape (Temple, a Menger sponge; Coral, an Apollonian sphere packing; or Crystals, folded octahedra), then morph it, colour it, make its creases glow and let it breathe. These change live. Lower **Sharpness** if it runs slowly; it also lowers itself when needed.
- **Rube Goldberg**: an endless contraption in place of the machine. Dominoes, cannons, seesaws, a wrecking ball, a teacup wheel, rocket and balloon lifts, a train, musical stairs and more, joined by gadgets that combine a trigger, a link, a funny object and a way to release the next ball. **New contraption** builds another one, **Speed** runs it slower or faster, **Gadgets** sets how often the combined gadgets turn up, and **Onlookers** how much scenery stands around. It follows the Theme, Seed, lighting and materials.
- **Life**: glowing pulses in the pipes, creatures (beetles, ladybirds and wind-up robots on the pipes, birds on the cables, plus fish, toy planes or space probes in their own themes), steam, sparks, sound and volume.
- **Poke**: hover over something and the cursor turns into a hand, the object glows and its name shows. Click or tap it to make it react: ducks squeak and spin, bells ring, kettles whistle, eyes blink, robots turn around. Switch it off with **Poke objects** in Life. The reaction then races down the pipes and sets off whatever they lead to; **Chain reactions** sets how many objects deep it goes (0 stops it).
- **Flight**: camera mode, glide and fly speed, field of view, eyes follow you, machine motion (how fast gears, propellers, bells and other moving parts go; 0 stops them), back to start.
- **Export**: the current view at any size, as PNG / JPG / WebP, or **Record video** as MP4 or WebM at the size picked there, with the app's sound. Set the length and frame rate in Flight; the red Stop button (or Esc) ends a recording early.

Built with WebGL1 and no libraries, on snicker-kit (desktop palettes and phone tabs) and `snicker-ui.js` (themes, export names).

## Changelog

- **2.9.0** — A **Rube Goldberg** machine that never ends: pull the string or push the ball, and every step sets off the next one, from dominoes and cannons to teacup wheels, boxing gloves and duck-powered elevators. The camera follows the action, or you can ride behind the ball, and a **Finish** button brings on a grand finale with fireworks.
- **2.8.0** — A **Fractal world**: an endless computed fractal around the machine that you can fly into, in three shapes you can morph and recolour, with an **Explore** camera that finds its own way through. The new Fractal theme adds Menger sponges, Sierpinski pyramids, sphereflakes, fractal trees, Hilbert pipes, Koch snowflakes, a romanesco and ducks on ducks. Existing seeds in Mixed areas now build different machines.
- **2.7.0** — **Marble runs**: marbles ride a lift, roll down clear tubes and drop into cups. Three new **themes**: an underwater room with fish and bubbles, a toy box and a space station, with 14 new objects. **Ride** through the machine on a pulse, a creature or a marble. **Chain reactions**: poke one object and the reaction runs down its pipes to the next. Existing seeds now build different machines.
- **2.6.0** — Fourteen new objects: an octopus, a snail, a flying saucer, a rocket, a merry-go-round, a jack-in-the-box, chattering teeth, a hot-air balloon, a diving helmet, an umbrella, torus knots, spinning rings, crystals and double helixes. Most move, and all of them react when poked. Existing seeds now build different machines.
- **2.5.2** — A **Sound on / off** button in the top bar (or press M) mutes everything, and the app remembers your choice next time.
- **2.5.1** — Pokeable things are now easy to find: the cursor turns into a hand, the object glows and its name appears. A **Poke objects** switch in Life turns poking off.
- **2.5.0** — **Record video** from the Export panel, as MP4 or WebM with sound, at any size up to 4K. The app now credits Shaun Ford, whose drawing inspired it.
- **2.4.0** — The machine comes alive: **glowing pulses** run through the pipes, beetles, ladybirds and wind-up robots crawl along them, and birds perch on the cables. **Poke** anything to make it react, with synthesised **sound**, steam and sparks. New **Night** and **Day sky** lighting, **themes** (kitchen, clock tower, greenhouse, workshop or mixed areas) and an **Endless world** to fly through.
- **2.3.0** — The machine is much denser: more devices, cables and columns by default, tighter packing, and new **Small parts** that fill the gaps. Pipes now carry **gadgets**: pressure gauges with twitching needles, turning handwheels, bolted junction boxes and dripping taps.
- **2.2.0** — Solid is now the default look, and every pipe, cable and flowing line is plugged in at both ends. New quirky objects, many of them moving: teapots that puff steam, rubber ducks, spinning gears and propellers, gramophone horns, glowing light bulbs, wobbling plungers, bouncing springs, swinging bells, turning hourglasses and moustached faces with googly eyes.
- **2.1.0** — New **Solid** look: the machine can be real metal, enamel, rubber or bone with shine and reflections, with or without ink outlines, plus four solid presets.
- **2.0.0** — Pipedream is now a 3D world you can fly through: glide on a loop or fly freely, with ink outlines, hatching and eyes that turn to follow you.
- **1.0.0** — First release: seeded pen-and-ink machines with tubes, cables, turned parts and watching eyes, with draw-on animation and export at any size.

## License

MIT © Brad Stefanov
