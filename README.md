# emberfall-tactics

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Naiononr/emberfall-tactics/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/Naiononr/emberfall-tactics/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

**Emberfall Tactics — The Ashen Banner.** A complete, original turn-based
tactics campaign that plays offline in a desktop browser from its own static
files. Five heroes — Banner Knight, Thorn Archer, Ember Mage, Dawn Cleric and
Ash Rogue — fight three hand-built battles: the Broken Ford, the Ruins of the
Tollhouse, and the Ashen Warlord himself.

Every hero moves once and acts once per turn, in either order, with an undo
for a misclicked move. Blue tiles show Dijkstra movement over real terrain
costs (woods, ruins and hills cost 2, the river blocks, wraiths drift over
anything); red tiles show attack targets; hovering a foe shows the full
forecast — damage, hit %, crit %, backstab, and whether they counterattack.
Cover matters: woods give +2 defence, ruins +3, hills extend ranged attacks
by a tile and add damage, and the wayshrine heals whoever holds it. Abilities
on cooldowns change fights: Shield Bash stuns, Thorn Volley and Fireball
blast a plus-shaped area (Fireball also burns), Mend heals, and Fan of Knives
hits every adjacent foe. Passives reward formation play — the knight's
Bulwark, the cleric's Dawnlight, the rogue's Backstab.

The enemy is a scoring AI: for every reachable tile and every target it weighs
expected damage, securing kills, finishing the wounded, hunting your cleric,
cover and hilltops, counterattack risk, and how many heroes can hit it back —
so brutes hold chokepoints, crossbows keep their distance, skirmishers chase
the bleeding, and the Warlord's Cinder Slam punishes a crowd before he
enrages below half health. Between battles you draft one of three boons
(heal, +attack, +plate, +movement); fallen heroes return at half health.
Win all three battles for a Commander rank from S to C.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Or serve the `game/` folder with any static HTTP server and open `index.html`.
No build step, no network requests, no dependencies, no image or audio files —
every sprite is drawn in code and every sound (swords, bows, fireballs,
healing chimes, phase horns) is synthesised WebAudio.

## Controls

- **Mouse / touch** — click a hero, then a blue tile to move or a red foe to attack
- **Tab** — next hero · **Q** — ability · **W** — wait · **U** — undo move
- **E** — end turn · **Arrow keys / WASD + Enter** — keyboard cursor and confirm
- **M** — mute · **R** — restart campaign · **Esc** — cancel / help

`?seed=N` fixes the dice for a replayable battle.

## Structure

- `game/index.html` — the page; loads `game/src/main.js`
- `game/src/main.js` — state, movement/combat rules, enemy AI, rendering, input
- `game/src/data.js` — terrain, the 11 classes, heroes, three maps, boons
- `game/src/audio.js` — synthesised sound effects
- `main.ts` — hands the entry in (copies `game/` + `screenshots/` to `/output`, writes the dossier)
- `serve.ts` — tiny local static server for `game/`

Entered on make.fun for the "Make the best turn-based tactics game" bounty
(`best-turn-based-tactics-game-20261213-1600`). MIT licensed; all art, names,
maps and code are original to this entry.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>
