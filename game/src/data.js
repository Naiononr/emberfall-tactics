// Emberfall Tactics — unit roster, terrain and the three campaign maps.
// Everything here is original to this entry: names, classes, maps and numbers.

export const TERRAIN = {
  '.': { name: 'Ashen Field', cost: 1, def: 0, blurb: 'Open ground. No cover.' },
  F: { name: 'Emberpine Wood', cost: 2, def: 2, blurb: '+2 defence, harder to hit. Costs 2 to enter.' },
  H: { name: 'Cinder Hill', cost: 2, def: 1, blurb: '+1 defence. Ranged units gain +1 range and +2 attack from here.' },
  R: { name: 'Fallen Ruins', cost: 2, def: 3, blurb: '+3 defence, much harder to hit. Costs 2 to enter.' },
  W: { name: 'River Silt', cost: 99, def: 0, blurb: 'Impassable. Ranged attacks fly over it.' },
  B: { name: 'Stone Bridge', cost: 1, def: 0, blurb: 'A narrow crossing. Hold it or lose the flank.' },
  S: { name: 'Wayshrine', cost: 1, def: 1, blurb: '+1 defence. Restores 6 HP at the start of your turn.' },
};

export const CLASSES = {
  knight: {
    title: 'Banner Knight', hp: 36, atk: 11, def: 5, mov: 4, range: [1, 1], color: '#e8b64c', dark: '#8a5a1d',
    weapon: 'sword', ability: { name: 'Shield Bash', key: 'Q', cd: 3, range: [1, 1], desc: '6 damage and STUN: the foe loses its next turn.' },
    passive: 'Bulwark: adjacent allies gain +2 defence.',
  },
  archer: {
    title: 'Thorn Archer', hp: 25, atk: 10, def: 2, mov: 5, range: [2, 4], color: '#7ec850', dark: '#3c6b24',
    weapon: 'bow', ability: { name: 'Thorn Volley', key: 'Q', cd: 3, range: [2, 4], desc: 'Rain arrows on a tile: 7 damage to foes in a plus shape.' },
    passive: 'Deadeye: +15% hit chance at range 3 or more.',
  },
  mage: {
    title: 'Ember Mage', hp: 23, atk: 12, def: 1, mov: 4, range: [2, 3], color: '#ff7a3c', dark: '#93350f',
    weapon: 'staff', ability: { name: 'Fireball', key: 'Q', cd: 3, range: [2, 3], desc: 'Explodes on a tile: 9 damage in a plus shape and BURN (4/turn).' },
    passive: 'Kindling: basic attacks set the target burning for 3 a turn.',
  },
  cleric: {
    title: 'Dawn Cleric', hp: 26, atk: 7, def: 3, mov: 4, range: [1, 2], color: '#f2e3a1', dark: '#9a7d2e',
    weapon: 'mace', ability: { name: 'Mend', key: 'Q', cd: 2, range: [0, 3], desc: 'Restore 15 HP to an ally (or herself) within 3 tiles.' },
    passive: 'Dawnlight: adjacent allies heal 3 HP at the start of your turn.',
  },
  rogue: {
    title: 'Ash Rogue', hp: 27, atk: 10, def: 2, mov: 6, range: [1, 1], color: '#b48ce8', dark: '#5b3a8a',
    weapon: 'daggers', ability: { name: 'Fan of Knives', key: 'Q', cd: 3, range: [0, 0], desc: 'Hit every adjacent foe for 7 damage. No target needed.' },
    passive: 'Backstab: +4 damage and +35% crit when an ally is beside the target.',
  },
  brute: {
    title: 'Cinder Brute', hp: 38, atk: 12, def: 4, mov: 3, range: [1, 1], color: '#c94f4f', dark: '#6e2222',
    weapon: 'axe', passive: 'Slow, thick-skinned, and hits like a falling gate.',
  },
  skirmisher: {
    title: 'Ash Skirmisher', hp: 25, atk: 9, def: 2, mov: 6, range: [1, 1], color: '#d97b4f', dark: '#7a3d1e',
    weapon: 'daggers', passive: 'Fast. Hunts whoever is already bleeding.',
  },
  crossbow: {
    title: 'Grave Crossbow', hp: 24, atk: 10, def: 2, mov: 4, range: [2, 4], color: '#a85858', dark: '#5c2b2b',
    weapon: 'bow', passive: 'Keeps its distance and picks at your healer.',
  },
  hexer: {
    title: 'Soot Hexer', hp: 23, atk: 11, def: 1, mov: 4, range: [2, 3], color: '#8a5fb0', dark: '#462a63',
    weapon: 'staff', passive: 'Its bolts leave you burning.',
  },
  wraith: {
    title: 'Silt Wraith', hp: 27, atk: 11, def: 2, mov: 5, range: [1, 1], color: '#6fc3c9', dark: '#2c5f66',
    weapon: 'claws', passive: 'Drifts over any terrain. Steals life with every hit.',
  },
  warlord: {
    title: 'The Ashen Warlord', hp: 60, atk: 15, def: 6, mov: 4, range: [1, 2], color: '#ffcf5c', dark: '#7a1f1f',
    weapon: 'sword', passive: 'Cinder Slam hits everyone around him. Enrages below half health.',
  },
};

export const HEROES = [
  { cls: 'knight', name: 'Sera Vale', x: 1, y: 3 },
  { cls: 'archer', name: 'Lio Fen', x: 0, y: 1 },
  { cls: 'mage', name: 'Ilya Ember', x: 0, y: 5 },
  { cls: 'cleric', name: 'Mira Sol', x: 0, y: 3 },
  { cls: 'rogue', name: 'Ash Kett', x: 1, y: 6 },
];

export const MAPS = [
  {
    name: 'I. The Broken Ford',
    objective: 'Rout the raiders holding the ford',
    intro: 'Raiders burned the tollhouse at dawn. Take the ford back — the bridge is narrow, the woods are cover, and the hill sees everything.',
    grid: [
      '....FF....H',
      '.F...WW..F.',
      '.....WW....',
      '..S..BB..R.',
      '.....WW....',
      '.H...WW..F.',
      '....FF.....',
      '..F....H.F.',
    ],
    foes: [
      { cls: 'brute', name: 'Ghor', x: 8, y: 3 },
      { cls: 'skirmisher', name: 'Vex', x: 9, y: 1 },
      { cls: 'crossbow', name: 'Pell', x: 10, y: 2 },
      { cls: 'hexer', name: 'Mother Soot', x: 9, y: 5 },
      { cls: 'skirmisher', name: 'Rook', x: 8, y: 6 },
    ],
  },
  {
    name: 'II. Ruins of the Tollhouse',
    objective: 'Clear the ruins — watch the wraiths',
    intro: 'The tollhouse ruins still smoulder. Wraiths drift through the rubble where your boots cannot follow. Hold the shrine, break their line.',
    grid: [
      '.FF..R...FF',
      '....R.R....',
      '..H.....H..',
      '.R..FF...R.',
      '....F.S....',
      '..R.....R..',
      '.H...FF..H.',
      'FF...R...F.',
    ],
    foes: [
      { cls: 'brute', name: 'Ghor the Returned', x: 8, y: 3 },
      { cls: 'wraith', name: 'Siltmother', x: 7, y: 1 },
      { cls: 'wraith', name: 'Pale Brother', x: 7, y: 6 },
      { cls: 'crossbow', name: 'Pell', x: 10, y: 1 },
      { cls: 'crossbow', name: 'Odile', x: 10, y: 6 },
      { cls: 'hexer', name: 'Mother Soot', x: 9, y: 4 },
      { cls: 'skirmisher', name: 'Vex', x: 8, y: 5 },
    ],
  },
  {
    name: 'III. The Ashen Banner',
    objective: 'Defeat the Ashen Warlord',
    intro: 'He planted his banner on the shrine hill and dares you to come and take it. Do not bunch up — his Cinder Slam punishes a crowd.',
    grid: [
      '..F..H...F.',
      '.R...F...R.',
      '....R.R....',
      '.F...S...F.',
      '....F.F....',
      '..H.....H..',
      '.R..F.F..R.',
      '..F.....F..',
    ],
    foes: [
      { cls: 'warlord', name: 'Kaizhar, Ashen Warlord', x: 9, y: 3 },
      { cls: 'brute', name: 'Banner Guard', x: 8, y: 2 },
      { cls: 'brute', name: 'Banner Guard', x: 8, y: 5 },
      { cls: 'hexer', name: 'Mother Soot', x: 10, y: 1 },
      { cls: 'crossbow', name: 'Odile', x: 10, y: 6 },
      { cls: 'wraith', name: 'Siltmother', x: 7, y: 4 },
      { cls: 'skirmisher', name: 'Vex', x: 8, y: 0 },
    ],
  },
];

export const BOONS = [
  { id: 'feast', name: 'Campfire Feast', desc: 'Every hero heals to full and fallen heroes return.' },
  { id: 'whetstone', name: 'Whetstones & Runes', desc: 'Every hero gains +2 attack for the rest of the campaign.' },
  { id: 'plate', name: 'Salvaged Plate', desc: 'Every hero gains +6 max HP and +1 defence.' },
  { id: 'boots', name: 'Ashwalker Boots', desc: 'Every hero gains +1 movement.' },
];
