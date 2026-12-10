# Arcane Rampart

A first-person wizard tower defence for one MagPad. You stand high on the castle's main wall, looking down over its battlements at the whole field, and hold the gate at its foot against a horde that crosses the valley from its camp by the river.

The day is clear while only the horde is on the field. When a boss arrives the sky turns to a red storm, and it clears again once the boss is slain.

Open it from the Arcade lobby. It uses the first player with an assigned input. Opened without the Arcade host, for example from a static file server, it plays with the mouse and arrow keys.

## How to play

The pad is a map of the battlefield. Slide the magnet left or right to aim across the field and push it away from you to aim farther out. A ring on the ground shows where you are aiming, and the sharpened stakes along both sides of the field mark how far the aim reaches.

- **Basic attack.** Your staff casts a Spark at the ring every two seconds. The ring fills as the next cast charges, and so do the runes up the staff. Any monster the next Spark would hit glows red for as long as it stays inside the ring.
- **Experience.** Every monster you slay gives experience. Each level opens three cards. Hold the pointer over a card for about a second to take it. With the mouse you can also click a card or press 1, 2 or 3.
- **Spells.** A learned spell casts itself whenever its cooldown ends. Aimed spells wait until a monster is in range of your aim, so they are never wasted on empty ground. A coloured ring or lane on the ground shows a waiting spell's reach.
- **The gate.** Monsters that reach the gate wall hammer on it. The run ends when the gate's health reaches zero.

| Spell | Aim | What it does |
| --- | --- | --- |
| Fireball | At the ring | A wide blast. |
| Chain Lightning | Monster nearest the ring | Leaps from monster to monster. |
| Frost Nova | At the ring | Chills monsters to a crawl. |
| Arcane Lance | From the wall through the ring | A beam that pierces everything in its lane. |
| Starfall | None | Meteors fall on random monsters across the field. |
| Shockwave | None | Hurts every monster and throws them all back from the gate. |

A spell has five ranks. Every rank makes it stronger, and at ranks 3 and 5 it **awakens into a new form** with a new name, a grander look and a new power. These ranks are offered on a gilded card.

Taking a card is an event on the field. The boon's name is written across the sky and the staff blazes in its colour. A new spell draws a great seal before the gate and calls a pillar of light into it; a new form adds a crown of lightning and a wave across the whole field. The battle slows for a moment while this happens, and the spell is then cast at once so you see what you chose.

| Spell | Rank 3 | Rank 5 |
| --- | --- | --- |
| Fireball | **Pyroclasm**: leaves burning ground | **Hellfire**: the blast hurls four cinder bombs around it |
| Chain Lightning | **Forked Lightning**: leaps reach farther | **Tempest**: a bolt from the sky that stuns all it strikes |
| Frost Nova | **Glacial Nova**: freezes monsters solid first | **Absolute Zero**: the ground stays frozen and chills all who cross it |
| Arcane Lance | **Arcane Ray**: pierced monsters are slowed | **Annihilation**: the beam fires a second time |
| Starfall | **Meteor Shower**: meteors leave burning craters | **Cataclysm**: a last great meteor falls on the strongest monster |
| Shockwave | **Earthshaker**: thrown monsters are slowed | **Worldbreaker**: a second wave follows the first |

Each form also looks like more than the one before it. The second form of a spell adds a second stage to its cast, and the last form reaches the sky:

| Spell | Rank 3 looks like | Rank 5 looks like |
| --- | --- | --- |
| Fireball | a larger ball, a tall standing column of flame and a ring of eight lesser blasts | a tower of fire to the clouds, split glowing ground, a second ring of eruptions |
| Chain Lightning | doubled leaps, and a fork from the sky on every monster struck | a great bolt from the storm on each one, with charge left crawling over the ground |
| Frost Nova | two rings of ice spikes and a white wind past the rim | a mountain of ice, three rings, a shaft of cold light and a turning blizzard |
| Arcane Lance | a wider ringed beam that sets its path alight in violet and leaves an afterglow | a beam as wide as a road, then a line of blasts running to the horizon |
| Starfall | meteors twice the size and white-hot, shooting stars raining all over the field, and a spout of fire and a wall of rock at every crater | a doom-rune under the last meteor, fire to the clouds and three rings of eruptions |
| Shockwave | a wall of rock that travels with the wave | five fissures of rock teeth with green fire and light breaking out of them |

Other cards speed up, strengthen, widen or split the basic attack, shorten every cooldown, add critical hits, or repair and arm the gate.

## Monsters and bosses

Ghouls come first. Wargs join on wave 2 and are fast. Gargoyles join on wave 3 and weave as they fly; aim at the ring beneath one. Orc Ravagers join on wave 4 and take many hits. Every monster grows tougher with each wave, and a wave lasts 28 seconds.

Every fifth wave brings a boss with its own health bar across the top of the screen. Fewer monsters arrive while a boss is alive, and slaying it repairs 35 gate health.

**The Ashen Wyrm** arrives on wave 5, and on every tenth wave after that.

1. It circles over the field. Aim at the ring beneath it.
2. It rears back and draws breath for 2.4 seconds while the lane it will burn glows red. Deal 8% of its health in that time and it is staggered: it falls, and takes 60% more damage for 4.5 seconds. The thin gold bar under its health shows your progress. If you fail, it breathes fire on the gate.
3. At 55% health its wings tear. It crashes, then prowls toward the gate on foot, spitting firebolts. A firebolt can be shot out of the air like any monster before it reaches the gate.
4. At 25% health it enrages. It attacks faster and a pack of wargs answers its roar.

**The Siege Giant** arrives on wave 10, and on every tenth wave after that. It simply walks to the gate and starts breaking it, and it has a great deal of health.

## Meta mode

Meta mode is for looking at the magic itself. It lets you set any spell to any rank and watch it cast, without playing up to it. Press `M` at any time, or add `?meta` to the address, and a panel opens on the left of the view. It is worked with the mouse and needs no controller.

- **Spells.** Each spell has a row of ranks from `–` (not known) to `5`. Click a rank to set the spell to it; it casts at once. The gold-edged ranks, 3 and 5, are where a spell takes a new form. `Cast` casts it again, and the `All spells` row sets all six together.
- **Practice field.** A standing formation of fifteen monsters takes the place of the waves. Each one that falls is replaced a moment later, and nothing is earned, so no card choice interrupts. Untick it to try your spells on the real horde.
- **Targets cannot die**, **Unbreakable gate** and **Quick recast** (every spell comes round within 2.5 s) keep the show going.
- **Upgrade moment.** When ticked, changing a rank also plays the banner, seal and pillar of taking that card.
- **Speed** runs the whole battle, effects included, at full, half or quarter speed.
- **Field** summons the dragon or the giant, or clears the field.

`Hide` or `M` folds the panel down to a chip and leaves meta mode on. `Leave meta mode` turns it off and returns to the menu. A run in meta mode sets no record.

## Changing the game

| File | What it holds |
| --- | --- |
| [src/grimoire.js](src/grimoire.js) | Every spell, its three forms and every upgrade card, with their numbers. Change balance here. |
| [src/world.js](src/world.js) | The rules: spawning, movement, damage, levelling and the dragon's fight. It draws nothing, so it can be run in Node. |
| [src/view.js](src/view.js) | The camera on the wall, lighting, the two moods of the sky, the staff, aiming marks and mouse aiming. |
| [src/effects.js](src/effects.js) | What every spell looks like in each of its forms: fire, smoke, sparks, marks on the ground, ice, beams and meteors. |
| [src/creatures.js](src/creatures.js) | The monsters: how each body is built and how it moves, attacks and dies. |
| [src/sculpt.js](src/sculpt.js) | The sculpting tools the monsters are made with, and the skin shader that lights them up when aimed at, struck, frozen or burning. |
| [src/scenery.js](src/scenery.js) | The land: terrain, river, mountains, forests, the enemy camp and the sky. |
| [src/flora.js](src/flora.js) | The forests' trees, grown from photographed sprigs and bark. |
| [src/castle.js](src/castle.js) | The wall you stand on, the bastions with their standards, and the outer wall. |
| [src/materials.js](src/materials.js) | How the scanned stone, timber and ground textures are turned into materials. |
| [src/assets.js](src/assets.js) | Loads everything in `assets/` before the game starts. |
| [src/textures.js](src/textures.js) | The few textures still painted in code: glows, grime, the standards' cloth and distant soldiers. |
| [src/main.js](src/main.js) | Input, pause and level-up screens, and the heads-up display. |
| [assets/](assets/README.md) | Skies, surfaces, foliage and scanned models from Poly Haven (CC0), with their sources. |
| [tools/](tools) | The scripts that downloaded and shrank those assets. |

Add `?debug` to the address to expose `window.rampart` in the browser console. `rampart.learn('fireball')` teaches a spell, `rampart.levelUp()` opens a card choice, `rampart.take({kind: 'rank', spell: 'fireball', rank: 3, title: 'Pyroclasm'})` takes a boon as if its card had been chosen, and `rampart.advance(30)` skips ahead 30 seconds.

The 3D engine is the copy of three.js already bundled with River Run, with a few of its add-ons (loaders and post-processing) beside it in `river-run/vendor/three/addons/`. An import map in `index.html` points every file at that one copy.
