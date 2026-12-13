// Emberfall Tactics — The Ashen Banner.
// A complete turn-based tactics campaign: 5 heroes with distinct classes and
// abilities, terrain cover, hit/damage forecasts, counterattacks, status
// effects (burn, stun), a scoring enemy AI, three hand-built maps, boons
// between battles, and a ranked campaign ending. Canvas 2D, no dependencies.

import { TERRAIN, CLASSES, HEROES, MAPS, BOONS } from './data.js';
import { sfx, setMuted, isMuted } from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 720;
const COLS = 11, ROWS = 8, TILE = 64;
const BX = 28, BY = 96;                 // board origin
const PANEL_X = 752;                    // right panel
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

// Deterministic RNG so ?seed=N replays a battle exactly (and screenshots match).
let rngState = (parseInt(params.get('seed') || '20261213', 10) >>> 0) || 1;
function rng() {
  rngState ^= rngState << 13; rngState ^= rngState >>> 17; rngState ^= rngState << 5;
  return ((rngState >>> 0) % 100000) / 100000;
}
const ri = (n) => Math.floor(rng() * n);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const key = (x, y) => x + ',' + y;
const inBoard = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;

// ---------------------------------------------------------------- state
const G = {
  screen: 'title',        // title | intro | battle | boon | victory | defeat
  mapIndex: 0, turn: 1, phase: 'player', busy: false,
  units: [], selected: null, hover: null, cursor: { x: 1, y: 3 },
  mode: 'idle',           // idle | move | attack | ability | heal | aoe
  reachable: new Map(), paths: new Map(), targets: [],
  log: [], particles: [], floaters: [], projectiles: [], shake: 0,
  kills: 0, heroesFallen: 0, totalTurns: 0, banner: null, bannerT: 0,
  boonChoices: [], hoverBtn: null, time: 0, forecast: null,
  undo: null, campaignAtk: 0, campaignMov: 0, campaignHp: 0, campaignDef: 0,
};
let uid = 1;

function makeUnit(spec, side) {
  const c = CLASSES[spec.cls];
  const bonus = side === 'player'
    ? { hp: G.campaignHp, atk: G.campaignAtk, def: G.campaignDef, mov: G.campaignMov }
    : { hp: 0, atk: 0, def: 0, mov: 0 };
  return {
    id: uid++, cls: spec.cls, name: spec.name, side, x: spec.x, y: spec.y,
    px: spec.x, py: spec.y, hp: c.hp + bonus.hp, maxHp: c.hp + bonus.hp,
    atk: c.atk + bonus.atk, def: c.def + bonus.def, mov: c.mov + bonus.mov,
    range: c.range, moved: false, acted: false, alive: true,
    burn: 0, stun: 0, cd: 0, flash: 0, lunge: 0, lungeDir: { x: 1, y: 0 }, bob: rng() * 6.28,
  };
}

function loadMap(index, keepHeroes) {
  const map = MAPS[index];
  G.mapIndex = index; G.turn = 1; G.phase = 'player'; G.mode = 'idle';
  G.selected = null; G.reachable.clear(); G.targets = []; G.forecast = null; G.undo = null;
  const heroes = keepHeroes && G.units.filter(u => u.side === 'player').length
    ? G.units.filter(u => u.side === 'player')
    : HEROES.map(h => makeUnit(h, 'player'));
  heroes.forEach((u, i) => {
    const start = HEROES[i];
    u.x = start.x; u.y = start.y; u.px = u.x; u.py = u.y;
    u.moved = u.acted = false; u.burn = 0; u.stun = 0; u.cd = 0;
    if (!u.alive) { u.alive = true; u.hp = Math.ceil(u.maxHp / 2); }
    else u.hp = clamp(u.hp + Math.ceil(u.maxHp * 0.35), 1, u.maxHp);
  });
  G.units = [...heroes, ...map.foes.map(f => makeUnit(f, 'enemy'))];
  G.log = [`${map.name} — ${map.objective}.`];
}

function terrainAt(x, y) { return TERRAIN[MAPS[G.mapIndex].grid[y][x]]; }
function tileChar(x, y) { return MAPS[G.mapIndex].grid[y][x]; }
function unitAt(x, y) { return G.units.find(u => u.alive && u.x === x && u.y === y) || null; }
function alliesOf(u) { return G.units.filter(v => v.alive && v.side === u.side); }
function foesOf(u) { return G.units.filter(v => v.alive && v.side !== u.side); }
function say(msg) { G.log.unshift(msg); G.log = G.log.slice(0, 7); if (statusEl) statusEl.textContent = msg; }
function banner(text, sub, color) { G.banner = { text, sub, color }; G.bannerT = 1.6; }

// ------------------------------------------------------------- movement
// Dijkstra over terrain costs; allies can be passed through, foes block.
function computeReachable(unit) {
  const reach = new Map([[key(unit.x, unit.y), 0]]);
  const paths = new Map([[key(unit.x, unit.y), [{ x: unit.x, y: unit.y }]]]);
  const queue = [{ x: unit.x, y: unit.y, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.cost > (reach.get(key(cur.x, cur.y)) ?? 99)) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (!inBoard(nx, ny)) continue;
      const occ = unitAt(nx, ny);
      if (occ && occ.side !== unit.side) continue;
      let step = terrainAt(nx, ny).cost;
      if (unit.cls === 'wraith') step = Math.min(step, 1);
      if (step >= 99) continue;
      const cost = cur.cost + step;
      if (cost > unit.mov) continue;
      if (cost < (reach.get(key(nx, ny)) ?? 99)) {
        reach.set(key(nx, ny), cost);
        paths.set(key(nx, ny), [...paths.get(key(cur.x, cur.y)), { x: nx, y: ny }]);
        queue.push({ x: nx, y: ny, cost });
      }
    }
  }
  // Cannot stop on an occupied tile (except own start).
  for (const k of [...reach.keys()]) {
    const [x, y] = k.split(',').map(Number);
    const occ = unitAt(x, y);
    if (occ && occ !== unit) { reach.delete(k); paths.delete(k); }
  }
  return { reach, paths };
}

function effectiveRange(unit, fromX = unit.x, fromY = unit.y) {
  let [lo, hi] = unit.range;
  if (hi >= 2 && tileChar(fromX, fromY) === 'H') hi += 1;
  return [lo, hi];
}
function inRange(unit, target, fromX = unit.x, fromY = unit.y) {
  const [lo, hi] = effectiveRange(unit, fromX, fromY);
  const d = Math.abs(target.x - fromX) + Math.abs(target.y - fromY);
  return d >= lo && d <= hi;
}

// --------------------------------------------------------------- combat
function defenceOf(unit) {
  let def = unit.def + terrainAt(unit.x, unit.y).def;
  const knightNear = alliesOf(unit).some(a => a.cls === 'knight' && a !== unit && dist(a, unit) === 1);
  if (knightNear) def += 2;
  return def;
}
function forecast(attacker, defender, fromX = attacker.x, fromY = attacker.y) {
  const d = Math.abs(defender.x - fromX) + Math.abs(defender.y - fromY);
  let atk = attacker.atk;
  if (d >= 2 && tileChar(fromX, fromY) === 'H') atk += 2;
  if (attacker.cls === 'warlord' && attacker.hp <= attacker.maxHp / 2) atk += 3;
  let crit = 10;
  const backstab = attacker.cls === 'rogue' &&
    alliesOf(attacker).some(a => a !== attacker && dist(a, defender) === 1);
  if (backstab) { atk += 4; crit += 35; }
  let hit = 92 - terrainAt(defender.x, defender.y).def * 7;
  if (attacker.cls === 'archer' && d >= 3) hit += 15;
  hit = clamp(hit, 50, 98);
  const dmg = Math.max(1, atk - defenceOf(defender));
  const canCounter = defender.alive && inRange(defender, { x: fromX, y: fromY });
  return { dmg, hit, crit, backstab, canCounter,
           counterDmg: canCounter ? Math.max(1, defender.atk - (attacker.def + terrainAt(fromX, fromY).def)) : 0 };
}

function burst(x, y, color, n = 16, speed = 130) {
  for (let i = 0; i < n; i++) {
    const a = rng() * 6.28, s = speed * (0.3 + rng());
    G.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0.5 + rng() * 0.5, t: 0, color, r: 2 + rng() * 3 });
  }
}
function floater(unit, text, color, big = false) {
  G.floaters.push({ x: BX + (unit.px + 0.5) * TILE, y: BY + unit.py * TILE - 6, text, color, t: 0, big });
}
const tileCenter = (x, y) => ({ x: BX + (x + 0.5) * TILE, y: BY + (y + 0.5) * TILE });
const wait = (ms) => new Promise(r => setTimeout(r, SHOT ? 0 : ms));

async function animateMove(unit, path) {
  sfx.move();
  for (const step of path.slice(1)) {
    const from = { x: unit.px, y: unit.py };
    const t0 = performance.now();
    await new Promise(resolve => {
      const tick = (now) => {
        const t = clamp((now - t0) / 150, 0, 1);
        unit.px = from.x + (step.x - from.x) * t;
        unit.py = from.y + (step.y - from.y) * t - Math.sin(t * Math.PI) * 0.12;
        if (t < 1 && !SHOT) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    unit.px = step.x; unit.py = step.y;
  }
  unit.x = path[path.length - 1].x; unit.y = path[path.length - 1].y;
  unit.px = unit.x; unit.py = unit.y;
}

async function animateAttack(attacker, defender) {
  const ranged = dist(attacker, defender) >= 2;
  attacker.lungeDir = { x: Math.sign(defender.x - attacker.x), y: Math.sign(defender.y - attacker.y) };
  if (ranged) {
    if (attacker.cls === 'archer' || attacker.cls === 'crossbow') sfx.bow(); else sfx.magic();
    const a = tileCenter(attacker.px, attacker.py), b = tileCenter(defender.px, defender.py);
    const kind = (attacker.cls === 'mage' || attacker.cls === 'hexer') ? 'ember' : 'arrow';
    G.projectiles.push({ x: a.x, y: a.y - 14, tx: b.x, ty: b.y - 14, t: 0, kind });
    await wait(280);
  } else {
    sfx.sword();
    attacker.lunge = 1;
    await wait(180);
    attacker.lunge = 0;
  }
}

function applyDamage(target, amount, source, label) {
  target.hp -= amount;
  target.flash = 1;
  floater(target, `-${amount}${label ? ' ' + label : ''}`, '#ffd9d9', amount >= 12);
  const c = tileCenter(target.px, target.py);
  burst(c.x, c.y - 10, target.side === 'player' ? '#ff9d7a' : '#ffb03c', amount >= 12 ? 26 : 14);
  if (target.hp <= 0 && target.alive) {
    target.hp = 0; target.alive = false;
    sfx.death(); G.shake = Math.max(G.shake, 6);
    burst(c.x, c.y - 10, '#ffffff', 30, 170);
    say(`${target.name} falls!`);
    if (target.side === 'enemy') { G.kills++; if (source && source.side === 'player') say(`${source.name} claims the kill.`); }
    else G.heroesFallen++;
    if (G.selected === target) clearSelection();
  }
}

async function performAttack(attacker, defender, isCounter = false) {
  await animateAttack(attacker, defender);
  const f = forecast(attacker, defender);
  if (rng() * 100 >= f.hit) {
    floater(defender, 'MISS', '#cfd8e3');
    sfx.miss(); say(`${attacker.name} attacks ${defender.name} — missed (${f.hit}% hit).`);
  } else {
    const crit = rng() * 100 < f.crit;
    const dmg = crit ? Math.ceil(f.dmg * 1.6) : f.dmg;
    if (crit) { sfx.crit(); G.shake = Math.max(G.shake, 7); floater(defender, 'CRIT!', '#ffe45c', true); }
    else sfx.hit();
    say(`${attacker.name} hits ${defender.name} for ${dmg}${crit ? ' (critical!)' : ''}${f.backstab ? ' — backstab!' : ''}.`);
    applyDamage(defender, dmg, attacker);
    if (defender.alive && (attacker.cls === 'mage' || attacker.cls === 'hexer')) {
      defender.burn = Math.max(defender.burn, 3);
      floater(defender, 'BURNING', '#ff9d3c');
    }
    if (attacker.cls === 'wraith' && attacker.alive) {
      const heal = Math.min(4, attacker.maxHp - attacker.hp);
      if (heal > 0) { attacker.hp += heal; floater(attacker, `+${heal}`, '#9fe8c9'); }
    }
  }
  await wait(320);
  // Counterattack: only if defender survived, is in range, and this was not itself a counter.
  if (!isCounter && defender.alive && attacker.alive && inRange(defender, attacker)) {
    say(`${defender.name} counterattacks!`);
    await performAttack(defender, attacker, true);
  }
}

async function performAbility(unit, targetTile, targetUnit) {
  const ability = CLASSES[unit.cls].ability;
  unit.cd = ability.cd + 1; // decremented at the start of each own turn
  say(`${unit.name} uses ${ability.name}!`);
  if (unit.cls === 'knight') {
    await animateAttack(unit, targetUnit);
    sfx.stun(); G.shake = Math.max(G.shake, 5);
    applyDamage(targetUnit, Math.max(1, 6 - Math.floor(defenceOf(targetUnit) / 2)), unit);
    if (targetUnit.alive) { targetUnit.stun = 1; floater(targetUnit, 'STUNNED', '#ffe45c', true); }
  } else if (unit.cls === 'archer' || unit.cls === 'mage') {
    const fire = unit.cls === 'mage';
    if (fire) sfx.magic(); else sfx.bow();
    const a = tileCenter(unit.px, unit.py), b = tileCenter(targetTile.x, targetTile.y);
    G.projectiles.push({ x: a.x, y: a.y - 16, tx: b.x, ty: b.y, t: 0, kind: fire ? 'fireball' : 'volley' });
    await wait(340);
    if (fire) { sfx.explosion(); G.shake = Math.max(G.shake, 8); }
    const cells = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dy] of cells) {
      const c = tileCenter(targetTile.x + dx, targetTile.y + dy);
      burst(c.x, c.y, fire ? '#ff7a3c' : '#cfe8a8', 12, 110);
      const victim = unitAt(targetTile.x + dx, targetTile.y + dy);
      if (victim && victim.side !== unit.side) {
        applyDamage(victim, Math.max(1, (fire ? 9 : 7) - Math.floor(defenceOf(victim) / 2)), unit);
        if (fire && victim.alive) { victim.burn = Math.max(victim.burn, 4); floater(victim, 'BURNING', '#ff9d3c'); }
      }
    }
  } else if (unit.cls === 'cleric') {
    sfx.heal();
    const heal = Math.min(15, targetUnit.maxHp - targetUnit.hp);
    targetUnit.hp += heal;
    floater(targetUnit, `+${heal} HP`, '#9fe8c9', true);
    const c = tileCenter(targetUnit.px, targetUnit.py);
    burst(c.x, c.y - 12, '#ffe9a3', 22, 80);
    say(`${unit.name} mends ${targetUnit.name} for ${heal} HP.`);
  } else if (unit.cls === 'rogue') {
    sfx.sword();
    unit.lunge = 1;
    await wait(200);
    unit.lunge = 0;
    for (const foe of foesOf(unit).filter(f => dist(f, unit) === 1)) {
      applyDamage(foe, Math.max(1, 7 - Math.floor(defenceOf(foe) / 2)), unit);
    }
  }
  await wait(300);
}

// ------------------------------------------------------------------ AI
// Scoring AI: every reachable tile × every target in range from that tile.
// Rewards expected damage, kills, finishing the wounded, hunting the cleric,
// cover and hilltops; punishes standing where many heroes can hit back.
function threatAt(unit, x, y) {
  let threat = 0;
  for (const foe of foesOf(unit)) {
    const reach = foe.mov + effectiveRange(foe)[1];
    if (Math.abs(foe.x - x) + Math.abs(foe.y - y) <= reach) threat += foe.atk;
  }
  return threat;
}

function planEnemyMove(unit) {
  const { reach, paths } = computeReachable(unit);
  let best = null;
  for (const k of reach.keys()) {
    const [x, y] = k.split(',').map(Number);
    const cover = terrainAt(x, y).def * 2.2;
    const danger = threatAt(unit, x, y) * (unit.hp <= unit.maxHp * 0.35 ? 0.55 : 0.28);
    for (const target of foesOf(unit)) {
      if (!inRange(unit, target, x, y)) continue;
      const f = forecast(unit, target, x, y);
      let score = (f.dmg * f.hit) / 10 + cover - danger;
      if (f.dmg >= target.hp) score += 26;                       // secure the kill
      score += (1 - target.hp / target.maxHp) * 9;               // focus the wounded
      if (target.cls === 'cleric') score += 7;                   // kill the healer
      if (target.cls === 'mage' || target.cls === 'archer') score += 3;
      if (f.canCounter) score -= f.counterDmg * 0.7;
      if (!best || score > best.score) best = { score, x, y, target, path: paths.get(k) };
    }
    // No attack from here: score the approach so the unit still closes in.
    const nearest = Math.min(...foesOf(unit).map(t => Math.abs(t.x - x) + Math.abs(t.y - y)));
    const approach = -nearest * 3 + cover - danger * 0.5 + (tileChar(x, y) === 'H' ? 2 : 0);
    if (!best || approach > best.score) best = { score: approach, x, y, target: null, path: paths.get(k) };
  }
  return best;
}

async function enemyPhase() {
  G.phase = 'enemy'; clearSelection();
  banner('ENEMY PHASE', MAPS[G.mapIndex].name, '#ff8a7a');
  sfx.enemyTurn();
  await wait(900);
  for (const unit of G.units.filter(u => u.side === 'enemy')) {
    if (!unit.alive || checkBattleEnd()) continue;
    if (unit.stun > 0) {
      unit.stun--; floater(unit, 'STUNNED — turn lost', '#ffe45c');
      say(`${unit.name} is stunned and loses the turn.`);
      await wait(550); continue;
    }
    if (unit.cd > 0) unit.cd--;
    // Warlord Cinder Slam when heroes crowd him.
    if (unit.cls === 'warlord' && unit.cd === 0) {
      const adjacent = foesOf(unit).filter(f => dist(f, unit) === 1);
      if (adjacent.length >= 2) {
        unit.cd = 3;
        say(`${unit.name} unleashes CINDER SLAM!`);
        sfx.explosion(); G.shake = 10;
        const c = tileCenter(unit.px, unit.py);
        burst(c.x, c.y, '#ff7a3c', 44, 220);
        for (const hero of adjacent) applyDamage(hero, Math.max(1, 10 - Math.floor(defenceOf(hero) / 2)), unit);
        await wait(650);
        if (checkBattleEnd()) return;
        continue;
      }
    }
    const plan = planEnemyMove(unit);
    if (plan && (plan.x !== unit.x || plan.y !== unit.y)) await animateMove(unit, plan.path);
    if (plan && plan.target && plan.target.alive && inRange(unit, plan.target)) {
      await performAttack(unit, plan.target);
    }
    await wait(240);
    if (checkBattleEnd()) return;
  }
  startPlayerTurn();
}

function startPlayerTurn() {
  G.turn++; G.totalTurns++;
  G.phase = 'player';
  banner(`TURN ${G.turn}`, 'Your move, Commander', '#ffd98a');
  sfx.turn();
  for (const u of G.units.filter(u => u.side === 'player' && u.alive)) {
    u.moved = false; u.acted = false;
    if (u.cd > 0) u.cd--;
    if (tileChar(u.x, u.y) === 'S' && u.hp < u.maxHp) {
      const heal = Math.min(6, u.maxHp - u.hp); u.hp += heal;
      floater(u, `+${heal} shrine`, '#9fe8c9');
    }
    const clericNear = alliesOf(u).some(a => a.cls === 'cleric' && a !== u && dist(a, u) === 1);
    if (clericNear && u.hp < u.maxHp) {
      const heal = Math.min(3, u.maxHp - u.hp); u.hp += heal;
      floater(u, `+${heal} dawnlight`, '#ffe9a3');
    }
  }
  applyBurn('player');
  const first = G.units.find(u => u.side === 'player' && u.alive && !u.acted);
  if (first) selectUnit(first);
}

function applyBurn(side) {
  for (const u of G.units.filter(u => u.side === side && u.alive && u.burn > 0)) {
    say(`${u.name} burns for ${u.burn}.`);
    floater(u, 'BURN', '#ff9d3c');
    applyDamage(u, u.burn, null);
    u.burn = Math.max(0, u.burn - 1);
  }
}

function checkBattleEnd() {
  if (G.screen !== 'battle') return true;
  const heroes = G.units.filter(u => u.side === 'player' && u.alive);
  const foes = G.units.filter(u => u.side === 'enemy' && u.alive);
  if (foes.length === 0) {
    G.busy = true;
    if (G.mapIndex >= MAPS.length - 1) {
      G.screen = 'victory'; sfx.victory();
      say('The Ashen Banner falls. The ford is free!');
    } else {
      const pool = [...BOONS].sort(() => rng() - 0.5);
      G.boonChoices = pool.slice(0, 3);
      G.screen = 'boon'; sfx.victory();
      say(`${MAPS[G.mapIndex].name} is yours. Choose a boon.`);
    }
    return true;
  }
  if (heroes.length === 0) {
    G.screen = 'defeat'; sfx.defeat();
    say('Your banner falls in the ash…');
    return true;
  }
  return false;
}

async function endPlayerTurn() {
  if (G.busy || G.phase !== 'player' || G.screen !== 'battle') return;
  G.busy = true;
  applyBurn('enemy');
  if (!checkBattleEnd()) await enemyPhase();
  G.busy = false;
}

// ------------------------------------------------------------- selection
function clearSelection() {
  G.selected = null; G.mode = 'idle'; G.reachable.clear(); G.targets = []; G.forecast = null;
}
function selectUnit(unit) {
  G.selected = unit;
  G.cursor = { x: unit.x, y: unit.y };
  if (unit.side === 'player' && !unit.moved) {
    const { reach, paths } = computeReachable(unit);
    G.reachable = reach; G.paths = paths; G.mode = 'move';
  } else if (unit.side === 'player' && !unit.acted) {
    G.reachable.clear(); G.mode = 'attack';
    G.targets = foesOf(unit).filter(f => inRange(unit, f));
  } else {
    G.reachable.clear(); G.targets = []; G.mode = 'idle';
  }
  G.forecast = null;
  sfx.select();
}
function refreshAfterMove(unit) {
  G.reachable.clear();
  if (!unit.acted) {
    G.mode = 'attack';
    G.targets = foesOf(unit).filter(f => inRange(unit, f));
    if (!G.targets.length) say(`${unit.name} moved — no foe in range. Q for ability, W to wait.`);
  } else { G.mode = 'idle'; G.targets = []; }
}

async function playerMove(unit, x, y) {
  const path = G.paths.get(key(x, y));
  if (!path) return;
  G.busy = true;
  G.undo = { unit, x: unit.x, y: unit.y };
  await animateMove(unit, path);
  unit.moved = true;
  G.busy = false;
  say(`${unit.name} moves to ${terrainAt(x, y).name}.`);
  refreshAfterMove(unit);
}

async function playerAttack(unit, target) {
  G.busy = true; G.targets = []; G.forecast = null;
  await performAttack(unit, target);
  unit.acted = true; G.undo = null;
  G.busy = false;
  if (!checkBattleEnd()) afterUnitDone(unit);
}
async function playerAbility(unit, tile, target) {
  G.busy = true; G.targets = []; G.forecast = null;
  await performAbility(unit, tile, target);
  unit.acted = true; G.undo = null;
  G.busy = false;
  if (!checkBattleEnd()) afterUnitDone(unit);
}
function afterUnitDone(unit) {
  if (!unit.moved && unit.alive) { selectUnit(unit); return; }
  const next = G.units.find(u => u.side === 'player' && u.alive && (!u.acted || !u.moved));
  if (next) selectUnit(next);
  else { clearSelection(); say('Every hero has acted. Press E or END TURN.'); }
}

function startAbility(unit) {
  const ability = CLASSES[unit.cls].ability;
  if (!ability || unit.acted) return;
  if (unit.cd > 0) { say(`${ability.name} is recharging (${unit.cd} turn${unit.cd > 1 ? 's' : ''}).`); sfx.error(); return; }
  if (unit.cls === 'rogue') {
    if (!foesOf(unit).some(f => dist(f, unit) === 1)) { say('Fan of Knives needs an adjacent foe.'); sfx.error(); return; }
    playerAbility(unit, null, null); return;
  }
  if (unit.cls === 'cleric') {
    G.mode = 'heal';
    G.targets = alliesOf(unit).filter(a => dist(a, unit) <= 3 && a.hp < a.maxHp);
    if (!G.targets.length) { say('Nobody within 3 tiles needs mending.'); sfx.error(); G.mode = 'attack'; }
    else say('Choose an ally to mend.');
    return;
  }
  if (unit.cls === 'knight') {
    G.mode = 'ability';
    G.targets = foesOf(unit).filter(f => dist(f, unit) === 1);
    if (!G.targets.length) { say('Shield Bash needs an adjacent foe.'); sfx.error(); G.mode = 'attack'; }
    else say('Choose a foe to stun.');
    return;
  }
  G.mode = 'aoe'; G.targets = [];
  say(`${ability.name}: click a tile in range — the plus shape is the blast.`);
}

function abilityTileValid(unit, x, y) {
  const [lo, hi] = CLASSES[unit.cls].ability.range;
  let max = hi;
  if (tileChar(unit.x, unit.y) === 'H') max += 1;
  const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
  return d >= lo && d <= max;
}

// -------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size = 16, color = '#f5ead2', align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px Georgia, 'Times New Roman', serif`;
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
// Stable per-tile pseudo-random for terrain decoration.
function tileRand(x, y, salt) {
  let n = (x * 374761393 + y * 668265263 + salt * 2246822519 + G.mapIndex * 3266489917) >>> 0;
  n = (n ^ (n >> 13)) >>> 0; n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function drawTerrain() {
  const grid = MAPS[G.mapIndex].grid;
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
    const px = BX + x * TILE, py = BY + y * TILE, ch = grid[y][x];
    const checker = (x + y) % 2 === 0;
    let base = checker ? '#7d8f57' : '#72834e';
    if (ch === 'W') base = '#3d6e8c';
    if (ch === 'H') base = checker ? '#9a8a5c' : '#8f7f52';
    if (ch === 'F') base = checker ? '#5c7444' : '#546c3e';
    if (ch === 'R') base = checker ? '#8b8578' : '#7f796c';
    if (ch === 'B') base = '#9c7a52';
    if (ch === 'S') base = checker ? '#a8a06a' : '#9d955f';
    ctx.fillStyle = base; ctx.fillRect(px, py, TILE, TILE);
    // speckle
    ctx.fillStyle = 'rgba(0,0,0,0.10)';
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(px + 6 + tileRand(x, y, i) * 50, py + 6 + tileRand(x, y, i + 9) * 50, 3, 2);
    }
    if (ch === 'W') {
      ctx.strokeStyle = 'rgba(190,225,245,0.55)'; ctx.lineWidth = 2;
      for (let i = 0; i < 3; i++) {
        const wy = py + 14 + i * 18 + Math.sin(G.time * 2 + x + i) * 2;
        ctx.beginPath(); ctx.moveTo(px + 8, wy);
        ctx.quadraticCurveTo(px + 32, wy - 5, px + 56, wy); ctx.stroke();
      }
    } else if (ch === 'F') {
      for (let i = 0; i < 3; i++) {
        const tx = px + 16 + tileRand(x, y, i + 20) * 32, ty = py + 20 + tileRand(x, y, i + 30) * 30;
        ctx.fillStyle = '#5a3d22'; ctx.fillRect(tx - 2, ty, 4, 10);
        ctx.fillStyle = i ? '#2f5527' : '#38632e';
        ctx.beginPath(); ctx.moveTo(tx, ty - 26); ctx.lineTo(tx - 13, ty + 2); ctx.lineTo(tx + 13, ty + 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,140,60,0.8)';
        ctx.beginPath(); ctx.arc(tx, ty - 24, 2.2, 0, 6.29); ctx.fill();
      }
    } else if (ch === 'H') {
      ctx.fillStyle = 'rgba(70,54,30,0.35)';
      ctx.beginPath(); ctx.moveTo(px + 8, py + 52); ctx.lineTo(px + 32, py + 16); ctx.lineTo(px + 56, py + 52); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#c9b98a';
      ctx.beginPath(); ctx.moveTo(px + 24, py + 28); ctx.lineTo(px + 32, py + 16); ctx.lineTo(px + 40, py + 28); ctx.lineTo(px + 32, py + 33); ctx.closePath(); ctx.fill();
    } else if (ch === 'R') {
      ctx.fillStyle = '#6d675c';
      ctx.fillRect(px + 8, py + 34, 20, 18); ctx.fillRect(px + 34, py + 22, 16, 30); ctx.fillRect(px + 14, py + 14, 12, 22);
      ctx.fillStyle = '#98917f';
      ctx.fillRect(px + 8, py + 34, 20, 4); ctx.fillRect(px + 34, py + 22, 16, 4); ctx.fillRect(px + 14, py + 14, 12, 4);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px + 40, py + 26); ctx.lineTo(px + 44, py + 44); ctx.stroke();
    } else if (ch === 'B') {
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      for (let i = 0; i < 4; i++) ctx.fillRect(px + 4 + i * 15, py + 3, 2, TILE - 6);
      ctx.fillStyle = '#7a5c3a'; ctx.fillRect(px, py + 2, TILE, 5); ctx.fillRect(px, py + TILE - 7, TILE, 5);
    } else if (ch === 'S') {
      ctx.strokeStyle = '#ffe9a3'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(px + 32, py + 32, 17 + Math.sin(G.time * 3) * 1.5, 0, 6.29); ctx.stroke();
      ctx.fillStyle = '#f7f0d0'; ctx.fillRect(px + 28, py + 12, 8, 26);
      ctx.fillStyle = '#d9b64c'; ctx.beginPath(); ctx.arc(px + 32, py + 11, 6, 0, 6.29); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(20,16,10,0.28)'; ctx.lineWidth = 1;
    ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
  }
  ctx.strokeStyle = '#2a1d12'; ctx.lineWidth = 4;
  ctx.strokeRect(BX - 2, BY - 2, COLS * TILE + 4, ROWS * TILE + 4);
}

function drawHighlights() {
  const pulse = 0.55 + Math.sin(G.time * 5) * 0.18;
  if (G.selected && G.phase === 'player') {
    for (const k of (G.mode === 'move' ? G.reachable.keys() : [])) {
      const [x, y] = k.split(',').map(Number);
      ctx.fillStyle = `rgba(90,170,255,${pulse * 0.45})`;
      ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
    }
    // Attack-range ring from current position once moved (or in attack mode).
    if (G.mode === 'attack' || G.mode === 'ability' || G.mode === 'heal') {
      for (const t of G.targets) {
        ctx.fillStyle = G.mode === 'heal' ? `rgba(120,255,170,${pulse * 0.5})` : `rgba(255,70,50,${pulse * 0.5})`;
        ctx.fillRect(BX + t.x * TILE + 2, BY + t.y * TILE + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = G.mode === 'heal' ? '#7dffb0' : '#ff5a3c'; ctx.lineWidth = 3;
        ctx.strokeRect(BX + t.x * TILE + 3, BY + t.y * TILE + 3, TILE - 6, TILE - 6);
      }
    }
    if (G.mode === 'aoe' && G.hover && abilityTileValid(G.selected, G.hover.x, G.hover.y)) {
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = G.hover.x + dx, y = G.hover.y + dy;
        if (!inBoard(x, y)) continue;
        ctx.fillStyle = `rgba(255,120,40,${pulse * 0.6})`;
        ctx.fillRect(BX + x * TILE + 2, BY + y * TILE + 2, TILE - 4, TILE - 4);
      }
    }
    // Path preview to hovered reachable tile.
    if (G.mode === 'move' && G.hover && G.paths.has(key(G.hover.x, G.hover.y))) {
      const path = G.paths.get(key(G.hover.x, G.hover.y));
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.setLineDash([2, 9]); ctx.lineCap = 'round';
      ctx.beginPath();
      path.forEach((p, i) => {
        const c = tileCenter(p.x, p.y);
        if (i === 0) ctx.moveTo(c.x, c.y); else ctx.lineTo(c.x, c.y);
      });
      ctx.stroke(); ctx.setLineDash([]);
    }
  }
  // Keyboard cursor / hover frame.
  const cur = G.hover || G.cursor;
  if (cur && inBoard(cur.x, cur.y) && G.screen === 'battle') {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2.5;
    ctx.strokeRect(BX + cur.x * TILE + 1.5, BY + cur.y * TILE + 1.5, TILE - 3, TILE - 3);
  }
}

function drawUnit(unit) {
  const c = CLASSES[unit.cls];
  const bob = Math.sin(G.time * 3 + unit.bob) * 1.6;
  const cx = BX + (unit.px + 0.5) * TILE + unit.lunge * unit.lungeDir.x * 16;
  const cy = BY + (unit.py + 0.5) * TILE + unit.lunge * unit.lungeDir.y * 16 + bob;
  const done = unit.side === 'player' && unit.moved && unit.acted;
  ctx.save();
  if (done) ctx.globalAlpha = 0.55;
  // shadow + team ring
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, cy + 24, 19, 6, 0, 0, 6.29); ctx.fill();
  ctx.strokeStyle = unit.side === 'player' ? '#ffd98a' : '#ff6a55';
  ctx.lineWidth = G.selected === unit ? 4 : 2.5;
  ctx.beginPath(); ctx.ellipse(cx, cy + 24, 21, 7.5, 0, 0, 6.29); ctx.stroke();
  if (G.selected === unit) {
    ctx.fillStyle = '#fff3c4';
    const ay = cy - 46 + Math.sin(G.time * 6) * 3;
    ctx.beginPath(); ctx.moveTo(cx - 8, ay); ctx.lineTo(cx + 8, ay); ctx.lineTo(cx, ay + 10); ctx.closePath(); ctx.fill();
  }
  const flash = unit.flash > 0;
  const body = flash ? '#ffffff' : c.color;
  const dark = flash ? '#dddddd' : c.dark;
  // cloak / body
  ctx.fillStyle = dark;
  ctx.beginPath(); ctx.moveTo(cx - 15, cy + 24); ctx.quadraticCurveTo(cx - 17, cy - 6, cx - 8, cy - 14);
  ctx.lineTo(cx + 8, cy - 14); ctx.quadraticCurveTo(cx + 17, cy - 6, cx + 15, cy + 24); ctx.closePath(); ctx.fill();
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.moveTo(cx - 11, cy + 24); ctx.quadraticCurveTo(cx - 12, cy - 4, cx - 6, cy - 13);
  ctx.lineTo(cx + 6, cy - 13); ctx.quadraticCurveTo(cx + 12, cy - 4, cx + 11, cy + 24); ctx.closePath(); ctx.fill();
  // belt + emblem
  ctx.fillStyle = 'rgba(30,20,10,0.75)'; ctx.fillRect(cx - 10, cy + 8, 20, 4);
  ctx.fillStyle = unit.side === 'player' ? '#fff3c4' : '#2a0f0f';
  ctx.beginPath(); ctx.arc(cx, cy - 2, 4.5, 0, 6.29); ctx.fill();
  // head
  ctx.fillStyle = flash ? '#fff' : (unit.cls === 'wraith' ? '#dff6f7' : '#f0c8a0');
  ctx.beginPath(); ctx.arc(cx, cy - 21, 10, 0, 6.29); ctx.fill();
  // hair / hood / helm by class
  ctx.fillStyle = dark;
  if (unit.cls === 'knight' || unit.cls === 'warlord' || unit.cls === 'brute') {
    ctx.beginPath(); ctx.arc(cx, cy - 23, 11, Math.PI, 6.29); ctx.fill();
    ctx.fillRect(cx - 11, cy - 24, 22, 4);
    if (unit.cls === 'warlord') { // horns + crown spike
      ctx.strokeStyle = '#ffe9a3'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.moveTo(cx - 9, cy - 30); ctx.quadraticCurveTo(cx - 18, cy - 40, cx - 13, cy - 46); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx + 9, cy - 30); ctx.quadraticCurveTo(cx + 18, cy - 40, cx + 13, cy - 46); ctx.stroke();
    } else {
      ctx.fillStyle = body; ctx.fillRect(cx - 2, cy - 40, 4, 12); // plume
    }
  } else if (unit.cls === 'mage' || unit.cls === 'hexer' || unit.cls === 'rogue') {
    ctx.beginPath(); ctx.moveTo(cx, cy - 44); ctx.lineTo(cx - 12, cy - 18); ctx.lineTo(cx + 12, cy - 18); ctx.closePath(); ctx.fill();
    ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy - 44, 3.5, 0, 6.29); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(cx, cy - 24, 10.5, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    ctx.fillRect(cx - 11, cy - 26, 5, 14); ctx.fillRect(cx + 6, cy - 26, 5, 14);
  }
  // eyes
  ctx.fillStyle = unit.side === 'enemy' ? '#c22' : '#26201a';
  ctx.beginPath(); ctx.arc(cx - 3.5, cy - 20, 1.5, 0, 6.29); ctx.arc(cx + 3.5, cy - 20, 1.5, 0, 6.29); ctx.fill();
  // weapon
  ctx.save(); ctx.translate(cx + 14, cy - 4); ctx.rotate(0.5 + unit.lunge * -0.9);
  ctx.strokeStyle = '#e8e2d4'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
  if (c.weapon === 'sword' || c.weapon === 'daggers') {
    ctx.beginPath(); ctx.moveTo(0, 8); ctx.lineTo(0, c.weapon === 'sword' ? -20 : -12); ctx.stroke();
    ctx.strokeStyle = '#8a5a1d'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-6, 2); ctx.lineTo(6, 2); ctx.stroke();
  } else if (c.weapon === 'axe') {
    ctx.strokeStyle = '#7a5c3a'; ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(0, -16); ctx.stroke();
    ctx.fillStyle = '#cfd4da'; ctx.beginPath(); ctx.moveTo(0, -18); ctx.quadraticCurveTo(14, -12, 10, 0); ctx.lineTo(0, -4); ctx.closePath(); ctx.fill();
  } else if (c.weapon === 'bow') {
    ctx.strokeStyle = '#7a5c3a'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, -4, 15, -1.25, 1.25); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(4.7, -18); ctx.lineTo(4.7, 10); ctx.stroke();
  } else if (c.weapon === 'staff') {
    ctx.strokeStyle = '#6b4a2a'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(0, -20); ctx.stroke();
    ctx.fillStyle = body; ctx.beginPath(); ctx.arc(0, -24, 5.5 + Math.sin(G.time * 4 + unit.bob) * 1, 0, 6.29); ctx.fill();
  } else if (c.weapon === 'mace') {
    ctx.strokeStyle = '#7a5c3a'; ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(0, -12); ctx.stroke();
    ctx.fillStyle = '#ffe9a3'; ctx.beginPath(); ctx.arc(0, -16, 6.5, 0, 6.29); ctx.fill();
  } else if (c.weapon === 'claws') {
    ctx.strokeStyle = '#dff6f7'; ctx.lineWidth = 2.5;
    for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * 4, 4); ctx.lineTo(i * 6, -10); ctx.stroke(); }
  }
  ctx.restore();
  if (unit.cls === 'knight') { // shield
    ctx.fillStyle = '#b8862e'; rr(cx - 24, cy - 12, 13, 24, 5); ctx.fill();
    ctx.fillStyle = '#e8b64c'; rr(cx - 22, cy - 10, 9, 20, 4); ctx.fill();
  }
  ctx.restore();
  // HP bar + status pips (never dimmed)
  const bw = 46, bx = cx - bw / 2, by = unit.py < 0.5 ? cy + 30 : cy - 42;
  ctx.fillStyle = 'rgba(12,8,5,0.8)'; rr(bx - 1, by - 1, bw + 2, 8, 3); ctx.fill();
  const frac = clamp(unit.hp / unit.maxHp, 0, 1);
  ctx.fillStyle = frac > 0.5 ? '#7ed957' : frac > 0.25 ? '#ffc93c' : '#ff5a3c';
  if (frac > 0) { rr(bx, by, bw * frac, 6, 3); ctx.fill(); }
  text(`${unit.hp}`, cx, by - 9, 12, '#ffffff', 'center', 800);
  let pip = '';
  if (unit.burn > 0) pip += '🔥';
  if (unit.stun > 0) pip += '💫';
  if (pip) text(pip, cx + 28, by - 2, 13, '#fff', 'left');
  if (unit.cls === 'warlord') text('★ BOSS', cx, by - 24, 13, '#ffe45c', 'center', 800);
}

// Clickable canvas buttons, rebuilt every frame.
let buttons = [];
function button(id, x, y, w, h, label, opts = {}) {
  buttons.push({ id, x, y, w, h, disabled: !!opts.disabled });
  const hovered = G.hoverBtn === id && !opts.disabled;
  ctx.fillStyle = opts.disabled ? 'rgba(70,60,50,0.7)' : hovered ? (opts.color || '#a86a24') : (opts.color || '#7c4d18');
  rr(x, y, w, h, 9); ctx.fill();
  ctx.strokeStyle = opts.disabled ? '#55483a' : '#e8c98a'; ctx.lineWidth = 1.6; rr(x, y, w, h, 9); ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, opts.size || 17, opts.disabled ? '#9a8d7a' : '#fff6e0', 'center', 800);
}
function wrap(str, x, y, maxWidth, size = 15, color = '#e8dcc2', lineHeight = 20, align = 'left') {
  ctx.font = `600 ${size}px Georgia, serif`;
  const words = str.split(' ');
  let line = '', yy = y;
  for (const word of words) {
    const trial = line ? line + ' ' + word : word;
    if (ctx.measureText(trial).width > maxWidth && line) {
      text(line, x, yy, size, color, align); line = word; yy += lineHeight;
    } else line = trial;
  }
  if (line) text(line, x, yy, size, color, align);
  return yy + lineHeight;
}

function drawPanel() {
  const map = MAPS[G.mapIndex];
  ctx.fillStyle = 'rgba(26,18,12,0.94)'; rr(PANEL_X, 84, 500, 528, 14); ctx.fill();
  ctx.strokeStyle = '#8a6a35'; ctx.lineWidth = 2; rr(PANEL_X, 84, 500, 528, 14); ctx.stroke();
  text(map.name, PANEL_X + 22, 112, 23, '#ffd98a', 'left', 800);
  text(`Turn ${G.turn} · ${G.phase === 'player' ? 'YOUR PHASE' : 'ENEMY PHASE'}`,
       PANEL_X + 478, 112, 16, G.phase === 'player' ? '#9fe8c9' : '#ff9d8a', 'right', 800);
  text(`Objective: ${map.objective}`, PANEL_X + 22, 140, 15, '#e8dcc2');
  const heroesAlive = G.units.filter(u => u.side === 'player' && u.alive).length;
  const foesAlive = G.units.filter(u => u.side === 'enemy' && u.alive).length;
  text(`Heroes ${heroesAlive}/5   ·   Foes remaining ${foesAlive}   ·   Kills ${G.kills}`,
       PANEL_X + 22, 164, 15, '#cbbd9d');
  // Turn-order chips: heroes then foes, dimmed when spent/dead.
  let chipX = PANEL_X + 22;
  for (const u of G.units) {
    const spent = !u.alive || (u.side === 'player' && u.moved && u.acted);
    ctx.globalAlpha = spent ? 0.32 : 1;
    ctx.fillStyle = CLASSES[u.cls].color;
    ctx.beginPath(); ctx.arc(chipX + 11, 192, 11, 0, 6.29); ctx.fill();
    ctx.strokeStyle = G.selected === u ? '#ffffff' : (u.side === 'player' ? '#ffd98a' : '#ff6a55');
    ctx.lineWidth = G.selected === u ? 3 : 1.6;
    ctx.beginPath(); ctx.arc(chipX + 11, 192, 11, 0, 6.29); ctx.stroke();
    text(u.name[0], chipX + 11, 193, 13, '#241a10', 'center', 900);
    ctx.globalAlpha = 1;
    chipX += 27;
    if (chipX > PANEL_X + 460) break;
  }

  const sel = G.selected;
  const hoverUnit = G.hover ? unitAt(G.hover.x, G.hover.y) : null;
  const focus = (hoverUnit && hoverUnit !== sel) ? hoverUnit : sel;
  let y = 228;
  if (focus) {
    const c = CLASSES[focus.cls];
    ctx.fillStyle = c.color; ctx.beginPath(); ctx.arc(PANEL_X + 40, y + 16, 17, 0, 6.29); ctx.fill();
    text(focus.name[0], PANEL_X + 40, y + 17, 19, '#241a10', 'center', 900);
    text(`${focus.name} — ${c.title}`, PANEL_X + 68, y + 8, 20, focus.side === 'player' ? '#ffe9b8' : '#ffb3a3', 'left', 800);
    text(`${focus.side === 'player' ? 'Hero' : 'Foe'} · on ${terrainAt(focus.x, focus.y).name}`,
         PANEL_X + 68, y + 30, 14, '#cbbd9d');
    y += 52;
    const [lo, hi] = effectiveRange(focus);
    const stats = [
      ['HP', `${focus.hp}/${focus.maxHp}`], ['ATK', focus.atk], ['DEF', defenceOf(focus)],
      ['MOVE', focus.mov], ['RANGE', lo === hi ? lo : `${lo}–${hi}`],
    ];
    stats.forEach(([label, value], i) => {
      const sx = PANEL_X + 22 + i * 94;
      ctx.fillStyle = 'rgba(255,240,210,0.08)'; rr(sx, y, 86, 46, 8); ctx.fill();
      text(label, sx + 43, y + 13, 12, '#b7a67f', 'center', 800);
      text(String(value), sx + 43, y + 32, 19, '#fff6e0', 'center', 800);
    });
    y += 58;
    if (c.ability) {
      const ready = focus.cd === 0;
      text(`⚡ ${c.ability.name}${ready ? ' (Q)' : ` — ready in ${focus.cd}`}`,
           PANEL_X + 22, y, 16, ready ? '#ffd98a' : '#9a8d7a', 'left', 800);
      y = wrap(c.ability.desc, PANEL_X + 22, y + 22, 456, 14, '#e8dcc2', 19);
    }
    y = wrap(c.passive, PANEL_X + 22, y + 4, 456, 14, '#b7e3c8', 19);
    if (focus.burn > 0) { text(`🔥 Burning: ${focus.burn} damage at turn start`, PANEL_X + 22, y + 2, 14, '#ffab6b'); y += 20; }
    if (focus.stun > 0) { text('💫 Stunned: loses its next turn', PANEL_X + 22, y + 2, 14, '#ffe45c'); y += 20; }
  } else {
    y = wrap('Click a hero to command them. Blue tiles are movement, red tiles are attack targets. Hover any tile to inspect its terrain.',
             PANEL_X + 22, y + 10, 456, 15, '#e8dcc2', 21);
  }

  // Forecast box when hovering a targetable foe.
  if (G.forecast && sel) {
    const f = G.forecast;
    ctx.fillStyle = 'rgba(90,26,18,0.85)'; rr(PANEL_X + 22, 470, 456, 62, 10); ctx.fill();
    ctx.strokeStyle = '#ff8a6a'; ctx.lineWidth = 1.6; rr(PANEL_X + 22, 470, 456, 62, 10); ctx.stroke();
    text(`⚔ ${sel.name} → ${f.target.name}: ${f.dmg} dmg · ${f.hit}% hit · ${f.crit}% crit${f.backstab ? ' · BACKSTAB' : ''}`,
         PANEL_X + 38, 492, 16, '#ffe3d6', 'left', 800);
    text(f.canCounter ? `Counterattack: ${f.counterDmg} damage back if they survive` : 'No counterattack — safe strike',
         PANEL_X + 38, 516, 14, '#ffc9b3');
  } else if (G.hover && inBoard(G.hover.x, G.hover.y)) {
    const t = terrainAt(G.hover.x, G.hover.y);
    ctx.fillStyle = 'rgba(255,240,210,0.07)'; rr(PANEL_X + 22, 470, 456, 62, 10); ctx.fill();
    text(`${t.name}${t.def ? `  ·  +${t.def} defence` : ''}`, PANEL_X + 38, 492, 16, '#ffe9b8', 'left', 800);
    text(t.blurb, PANEL_X + 38, 516, 14, '#e8dcc2');
  }

  // Action buttons.
  const canAct = sel && sel.side === 'player' && G.phase === 'player' && !G.busy;
  const ability = sel ? CLASSES[sel.cls].ability : null;
  button('ability', PANEL_X + 22, 546, 218, 44,
         ability ? `⚡ ${ability.name} (Q)` : '⚡ Ability',
         { disabled: !canAct || !ability || sel.acted || sel.cd > 0, size: 16 });
  button('wait', PANEL_X + 252, 546, 104, 44, 'Wait (W)',
         { disabled: !canAct || (sel.moved && sel.acted), color: '#4c5a68', size: 16 });
  button('undo', PANEL_X + 368, 546, 110, 44, 'Undo (U)',
         { disabled: !G.undo || G.busy, color: '#4c5a68', size: 16 });
  button('endturn', PANEL_X + 22, 600, 456, 0 + 0, '', { disabled: true }); // spacer guard (h=0, invisible)
  buttons.pop();
}

function drawTopBar() {
  ctx.fillStyle = 'rgba(22,15,10,0.92)'; ctx.fillRect(0, 0, W, 72);
  ctx.fillStyle = '#8a6a35'; ctx.fillRect(0, 72, W, 3);
  text('⚔ EMBERFALL TACTICS', 28, 36, 27, '#ffd98a', 'left', 900);
  text('The Ashen Banner · a three-battle campaign', 378, 38, 15, '#cbbd9d');
  text(`Battle ${G.mapIndex + 1} of 3`, 1010, 36, 17, '#e8dcc2', 'right', 800);
  button('mute', 1030, 16, 104, 40, isMuted() ? '🔇 Muted' : '🔊 Sound', { color: '#4c5a68', size: 15 });
  button('help', 1146, 16, 104, 40, '? Help', { color: '#4c5a68', size: 15 });
}

function drawLogAndHints() {
  ctx.fillStyle = 'rgba(22,15,10,0.88)'; rr(BX, 618, COLS * TILE, 78, 12); ctx.fill();
  ctx.strokeStyle = '#8a6a35'; ctx.lineWidth = 1.6; rr(BX, 618, COLS * TILE, 78, 12); ctx.stroke();
  G.log.slice(0, 3).forEach((line, i) => {
    text((i === 0 ? '▸ ' : '  ') + line, BX + 16, 638 + i * 21, 15,
         i === 0 ? '#fff3d6' : '#b7a67f', 'left', i === 0 ? 800 : 600);
  });
  const hint = G.screen !== 'battle' ? '' :
    G.phase === 'enemy' ? 'Enemy phase — watch their move…' :
    G.mode === 'aoe' ? 'Click a tile in range to unleash the blast · Esc cancels' :
    G.mode === 'heal' ? 'Click a highlighted ally to mend them · Esc cancels' :
    G.mode === 'ability' ? 'Click a highlighted foe · Esc cancels' :
    G.mode === 'move' ? 'Click a blue tile to move · click a red foe to attack instead · Tab next hero' :
    G.mode === 'attack' ? 'Click a red foe to attack · Q ability · W wait · E end turn' :
    'Tab select hero · E end turn · arrows + Enter work too';
  if (hint) text(hint, BX + COLS * TILE / 2, 709, 13, '#9a8d7a', 'center');
  button('endturn', PANEL_X + 22, 620, 456, 56,
         G.phase === 'player' ? 'END TURN  (E)  →' : 'ENEMY PHASE…',
         { disabled: G.phase !== 'player' || G.busy, size: 21, color: '#8a3b1d' });
  text('Tab cycle · Q ability · W wait · U undo · M mute · R restart',
       PANEL_X + 250, 696, 13, '#9a8d7a', 'center');
}

function drawBanner() {
  if (!G.banner || G.bannerT <= 0) return;
  const a = clamp(G.bannerT / 0.4, 0, 1) * clamp((1.6 - G.bannerT) / 0.25 + 0.2, 0, 1);
  ctx.save(); ctx.globalAlpha = a;
  ctx.fillStyle = 'rgba(16,10,6,0.72)'; ctx.fillRect(0, 300, W, 120);
  ctx.fillStyle = G.banner.color; ctx.fillRect(0, 300, W, 3); ctx.fillRect(0, 417, W, 3);
  text(G.banner.text, W / 2, 348, 52, G.banner.color, 'center', 900);
  text(G.banner.sub, W / 2, 392, 20, '#f5ead2', 'center', 600);
  ctx.restore();
}

function drawBackdrop() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#2c1c11'); grad.addColorStop(0.55, '#1d130c'); grad.addColorStop(1, '#120c08');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // drifting embers
  for (let i = 0; i < 46; i++) {
    const ex = (tileRand(i, 7, 3) * W + G.time * (8 + i % 5 * 4)) % W;
    const ey = H - ((tileRand(i, 11, 5) * H + G.time * (14 + i % 7 * 5)) % H);
    ctx.fillStyle = `rgba(255,${140 + (i % 4) * 24},60,${0.25 + 0.35 * Math.abs(Math.sin(G.time * 2 + i))})`;
    ctx.beginPath(); ctx.arc(ex, ey, 1.6 + (i % 3), 0, 6.29); ctx.fill();
  }
  // distant hills + banner poles
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.moveTo(0, 640);
  for (let x = 0; x <= W; x += 80) ctx.lineTo(x, 600 + Math.sin(x * 0.008) * 46);
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();
}

function drawTitle() {
  drawBackdrop();
  // The board behind, dimmed, as a living backdrop.
  ctx.save(); ctx.globalAlpha = 0.5;
  drawTerrain();
  for (const u of G.units.filter(u => u.alive)) drawUnit(u);
  ctx.restore();
  ctx.fillStyle = 'rgba(14,9,6,0.55)'; ctx.fillRect(0, 0, W, H);
  text('⚔', W / 2, 128, 54, '#ffd98a', 'center', 900);
  text('EMBERFALL TACTICS', W / 2, 196, 72, '#ffd98a', 'center', 900);
  text('—  T H E   A S H E N   B A N N E R  —', W / 2, 244, 22, '#ffab6b', 'center', 800);
  wrap('Five heroes. Three battles. One warlord who burned the ford and planted his banner on the shrine hill. ' +
       'Use woods, ruins and high ground, stun, burn and backstab your way through — every hero has an ability, every tile matters.',
       W / 2, 292, 760, 18, '#f5ead2', 26, 'center');
  // hero roster cards
  HEROES.forEach((h, i) => {
    const c = CLASSES[h.cls];
    const x = 140 + i * 204, y = 392;
    ctx.fillStyle = 'rgba(30,20,13,0.92)'; rr(x, y, 188, 128, 12); ctx.fill();
    ctx.strokeStyle = c.color; ctx.lineWidth = 2; rr(x, y, 188, 128, 12); ctx.stroke();
    ctx.fillStyle = c.color; ctx.beginPath(); ctx.arc(x + 94, y + 34, 20, 0, 6.29); ctx.fill();
    text(h.name[0], x + 94, y + 35, 22, '#241a10', 'center', 900);
    text(h.name, x + 94, y + 70, 17, '#fff6e0', 'center', 800);
    text(c.title, x + 94, y + 92, 13.5, '#cbbd9d', 'center');
    text(`⚡ ${c.ability.name}`, x + 94, y + 112, 13.5, '#ffd98a', 'center', 800);
  });
  button('start', W / 2 - 170, 552, 340, 62, '▶  BEGIN THE CAMPAIGN', { size: 21, color: '#8a3b1d' });
  text('Mouse or keyboard · Tab cycle heroes · Q ability · E end turn · ?seed=N replays a battle',
       W / 2, 648, 15, '#b7a67f', 'center');
  text('An original tactics game — all art drawn in code, all sound synthesised. No downloads, plays offline.',
       W / 2, 676, 14, '#8d7c5f', 'center');
}

function drawIntro() {
  drawBackdrop(); drawTerrain();
  for (const u of G.units.filter(u => u.alive)) drawUnit(u);
  ctx.fillStyle = 'rgba(14,9,6,0.62)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(30,20,13,0.96)'; rr(290, 170, 700, 340, 18); ctx.fill();
  ctx.strokeStyle = '#e8c98a'; ctx.lineWidth = 2.5; rr(290, 170, 700, 340, 18); ctx.stroke();
  const map = MAPS[G.mapIndex];
  text(map.name, W / 2, 228, 40, '#ffd98a', 'center', 900);
  text(`Objective: ${map.objective}`, W / 2, 272, 19, '#ffab6b', 'center', 800);
  wrap(map.intro, W / 2, 322, 600, 18, '#f5ead2', 27, 'center');
  wrap('Blue tiles = movement · red = attack targets · hover a foe for the damage forecast. Woods and ruins are cover; hills extend ranged attacks.',
       W / 2, 408, 600, 15, '#cbbd9d', 22, 'center');
  button('begin', W / 2 - 150, 512 - 74, 300, 56, '⚔  TO BATTLE', { size: 20, color: '#8a3b1d' });
}

function drawBoon() {
  drawBackdrop(); drawTerrain();
  for (const u of G.units.filter(u => u.alive)) drawUnit(u);
  ctx.fillStyle = 'rgba(14,9,6,0.66)'; ctx.fillRect(0, 0, W, H);
  text('🏆  VICTORY!', W / 2, 150, 54, '#ffd98a', 'center', 900);
  text(`${MAPS[G.mapIndex].name} is yours. The camp offers one boon before the next battle:`,
       W / 2, 202, 19, '#f5ead2', 'center');
  G.boonChoices.forEach((boon, i) => {
    const x = 190 + i * 310, y = 258;
    ctx.fillStyle = 'rgba(34,23,15,0.97)'; rr(x, y, 290, 220, 16); ctx.fill();
    ctx.strokeStyle = G.hoverBtn === 'boon' + i ? '#ffe9a3' : '#8a6a35';
    ctx.lineWidth = G.hoverBtn === 'boon' + i ? 3.5 : 2; rr(x, y, 290, 220, 16); ctx.stroke();
    text(['🍖', '⚔', '🛡', '🥾'][BOONS.indexOf(boon)], x + 145, y + 52, 44, '#fff', 'center');
    text(boon.name, x + 145, y + 108, 21, '#ffd98a', 'center', 800);
    wrap(boon.desc, x + 145, y + 136, 248, 15.5, '#f5ead2', 22, 'center');
    button('boon' + i, x + 45, y + 172, 200, 38, 'Choose', { size: 16 });
  });
  text(`Heroes standing: ${G.units.filter(u => u.side === 'player' && u.alive).length}/5 · fallen heroes return at half health`,
       W / 2, 540, 16, '#cbbd9d', 'center');
}

function campaignRank() {
  const score = 100 - G.heroesFallen * 12 - Math.max(0, G.totalTurns - 18) * 2;
  return score >= 88 ? 'S' : score >= 72 ? 'A' : score >= 54 ? 'B' : 'C';
}
function drawEnd(won) {
  drawBackdrop(); drawTerrain();
  for (const u of G.units.filter(u => u.alive)) drawUnit(u);
  ctx.fillStyle = 'rgba(14,9,6,0.7)'; ctx.fillRect(0, 0, W, H);
  text(won ? '👑  THE BANNER FALLS' : '💀  YOUR BANNER FALLS', W / 2, 180, 56,
       won ? '#ffd98a' : '#ff8a7a', 'center', 900);
  wrap(won
    ? 'Kaizhar kneels in the ash and the ford runs clear again. Sera plants the dawn banner where his stood — Emberfall is free.'
    : 'The ash takes another banner. But banners can be raised again, Commander.',
    W / 2, 248, 720, 19, '#f5ead2', 28, 'center');
  const rows = [
    ['Battles won', won ? '3 / 3' : `${G.mapIndex} / 3`],
    ['Foes defeated', String(G.kills)],
    ['Heroes fallen', String(G.heroesFallen)],
    ['Total turns', String(G.totalTurns)],
  ];
  rows.forEach(([label, value], i) => {
    const y = 340 + i * 44;
    ctx.fillStyle = 'rgba(255,240,210,0.07)'; rr(W / 2 - 240, y - 18, 480, 38, 9); ctx.fill();
    text(label, W / 2 - 214, y + 1, 17, '#cbbd9d');
    text(value, W / 2 + 214, y + 1, 19, '#fff6e0', 'right', 800);
  });
  if (won) text(`Commander rank:  ${campaignRank()}`, W / 2, 536, 30, '#ffe45c', 'center', 900);
  button('restart', W / 2 - 170, 578, 340, 58, '↻  PLAY THE CAMPAIGN AGAIN', { size: 18, color: '#8a3b1d' });
}

function drawHelp() {
  ctx.fillStyle = 'rgba(10,7,5,0.78)'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(30,20,13,0.98)'; rr(240, 84, 800, 552, 18); ctx.fill();
  ctx.strokeStyle = '#e8c98a'; ctx.lineWidth = 2.5; rr(240, 84, 800, 552, 18); ctx.stroke();
  text('HOW TO COMMAND', W / 2, 130, 34, '#ffd98a', 'center', 900);
  const lines = [
    ['Goal', 'Win three battles. Rout the foe, choose a boon, then face the Ashen Warlord.'],
    ['Your phase', 'Each hero may move once and act once, in either order. Click a hero, then a blue tile to move or a red foe to attack.'],
    ['Forecast', 'Hover a targetable foe: damage, hit %, crit % and whether they counterattack. Cover lowers both damage and hit chance.'],
    ['Terrain', 'Woods +2 def, ruins +3, hill +1 and +1 range/+2 attack for ranged units, shrine heals, river blocks.'],
    ['Abilities (Q)', 'Shield Bash stuns · Thorn Volley & Fireball blast a plus shape · Mend heals · Fan of Knives hits all adjacent foes.'],
    ['Status', 'Burn ticks at the owner\u2019s turn start. Stun skips a whole turn. Backstab rewards surrounding a foe.'],
    ['Keys', 'Tab next hero · Q ability · W wait · U undo move · E end turn · arrows + Enter · M mute · R restart · Esc cancel.'],
  ];
  let y = 182;
  for (const [label, body] of lines) {
    text(label, 292, y, 17, '#ffab6b', 'left', 800);
    y = wrap(body, 470, y, 520, 15.5, '#f5ead2', 21) + 12;
  }
  button('closehelp', W / 2 - 110, 566, 220, 48, 'Back to battle', { size: 17 });
}
let showHelp = false;

function draw() {
  buttons = [];
  ctx.save();
  if (G.shake > 0) ctx.translate((rng() - 0.5) * G.shake, (rng() - 0.5) * G.shake);
  if (G.screen === 'title') drawTitle();
  else if (G.screen === 'intro') drawIntro();
  else if (G.screen === 'boon') drawBoon();
  else if (G.screen === 'victory') drawEnd(true);
  else if (G.screen === 'defeat') drawEnd(false);
  else {
    drawBackdrop();
    drawTerrain();
    drawHighlights();
    const sorted = [...G.units.filter(u => u.alive)].sort((a, b) => a.py - b.py);
    for (const u of sorted) drawUnit(u);
    drawPanel();
    drawLogAndHints();
    drawTopBar();
  }
  // projectiles, particles, floaters
  for (const p of G.projectiles) {
    ctx.save(); ctx.translate(p.x, p.y);
    if (p.kind === 'arrow' || p.kind === 'volley') {
      ctx.rotate(Math.atan2(p.ty - p.y, p.tx - p.x));
      ctx.strokeStyle = '#f0e0b8'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(-12, 0); ctx.lineTo(10, 0); ctx.stroke();
      ctx.fillStyle = '#cfd4da'; ctx.beginPath(); ctx.moveTo(16, 0); ctx.lineTo(8, -4); ctx.lineTo(8, 4); ctx.closePath(); ctx.fill();
    } else {
      const r = p.kind === 'fireball' ? 11 : 7;
      const g = ctx.createRadialGradient(0, 0, 1, 0, 0, r + 6);
      g.addColorStop(0, '#fff3c4'); g.addColorStop(0.5, '#ff9d3c'); g.addColorStop(1, 'rgba(255,80,30,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r + 6, 0, 6.29); ctx.fill();
    }
    ctx.restore();
  }
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(1 - p.t / p.life, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.29); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const f of G.floaters) {
    ctx.globalAlpha = clamp(1.4 - f.t, 0, 1);
    ctx.font = `900 ${f.big ? 26 : 19}px Georgia, serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,10,5,0.85)';
    ctx.strokeText(f.text, f.x, f.y - f.t * 44);
    ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - f.t * 44);
  }
  ctx.globalAlpha = 1;
  drawBanner();
  if (showHelp) drawHelp();
  ctx.restore();
}

// ---------------------------------------------------------------- input
function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * W / rect.width,
    y: (event.clientY - rect.top) * H / rect.height,
  };
}
function tileAtPos(pos) {
  const x = Math.floor((pos.x - BX) / TILE), y = Math.floor((pos.y - BY) / TILE);
  return inBoard(x, y) ? { x, y } : null;
}
function updateForecast() {
  G.forecast = null;
  const sel = G.selected;
  if (!sel || G.phase !== 'player' || !G.hover) return;
  const target = unitAt(G.hover.x, G.hover.y);
  if (target && target.side === 'enemy' && !sel.acted && inRange(sel, target)) {
    G.forecast = { ...forecast(sel, target), target };
  }
}

function newCampaign() {
  G.kills = 0; G.heroesFallen = 0; G.totalTurns = 0;
  G.campaignAtk = 0; G.campaignMov = 0; G.campaignHp = 0; G.campaignDef = 0;
  G.units = [];
  loadMap(0, false);
  G.screen = 'intro';
}
function applyBoon(boon) {
  if (boon.id === 'feast') {
    for (const u of G.units.filter(u => u.side === 'player')) { u.alive = true; u.hp = u.maxHp; }
  } else if (boon.id === 'whetstone') {
    G.campaignAtk += 2;
    for (const u of G.units.filter(u => u.side === 'player')) u.atk += 2;
  } else if (boon.id === 'plate') {
    G.campaignHp += 6; G.campaignDef += 1;
    for (const u of G.units.filter(u => u.side === 'player')) { u.maxHp += 6; u.hp += 6; u.def += 1; }
  } else if (boon.id === 'boots') {
    G.campaignMov += 1;
    for (const u of G.units.filter(u => u.side === 'player')) u.mov += 1;
  }
  sfx.boon();
  say(`Boon chosen: ${boon.name}.`);
  loadMap(G.mapIndex + 1, true);
  G.busy = false;
  G.screen = 'intro';
}

function handleButton(id) {
  if (id === 'mute') { setMuted(!isMuted()); return; }
  if (id === 'help') { showHelp = true; return; }
  if (id === 'closehelp') { showHelp = false; return; }
  if (id === 'start') { newCampaign(); sfx.turn(); return; }
  if (id === 'begin') {
    G.screen = 'battle'; G.busy = false;
    banner('YOUR PHASE', MAPS[G.mapIndex].objective, '#ffd98a');
    sfx.turn();
    const first = G.units.find(u => u.side === 'player' && u.alive);
    if (first) selectUnit(first);
    return;
  }
  if (id === 'restart') { newCampaign(); return; }
  if (id.startsWith('boon')) { applyBoon(G.boonChoices[Number(id.slice(4))]); return; }
  if (G.screen !== 'battle') return;
  if (id === 'endturn') endPlayerTurn();
  else if (id === 'ability' && G.selected) startAbility(G.selected);
  else if (id === 'wait' && G.selected) {
    const u = G.selected; u.moved = true; u.acted = true; G.undo = null;
    say(`${u.name} waits.`);
    afterUnitDone(u);
  } else if (id === 'undo' && G.undo) {
    const { unit, x, y } = G.undo;
    unit.x = x; unit.y = y; unit.px = x; unit.py = y; unit.moved = false;
    G.undo = null; selectUnit(unit);
    say(`${unit.name} steps back.`);
  }
}

async function handleTile(tile) {
  if (G.screen !== 'battle' || G.busy || G.phase !== 'player' || !tile) return;
  const clicked = unitAt(tile.x, tile.y);
  const sel = G.selected;
  if (sel && sel.side === 'player') {
    if (G.mode === 'aoe') {
      if (abilityTileValid(sel, tile.x, tile.y)) { await playerAbility(sel, tile, null); return; }
      say('That tile is out of ability range.'); sfx.error(); return;
    }
    if (G.mode === 'heal' && clicked && G.targets.includes(clicked)) {
      await playerAbility(sel, tile, clicked); return;
    }
    if (G.mode === 'ability' && clicked && G.targets.includes(clicked)) {
      await playerAbility(sel, tile, clicked); return;
    }
    if (clicked && clicked.side === 'enemy' && !sel.acted && inRange(sel, clicked)) {
      await playerAttack(sel, clicked); return;
    }
    if (!sel.moved && G.reachable.has(key(tile.x, tile.y)) && !(tile.x === sel.x && tile.y === sel.y)) {
      await playerMove(sel, tile.x, tile.y); return;
    }
  }
  if (clicked) selectUnit(clicked);
  else if (sel && sel.side === 'player') say('Blue tiles move, red foes can be attacked. Tab switches hero.');
}

canvas.addEventListener('pointermove', (event) => {
  const pos = canvasPos(event);
  G.hover = tileAtPos(pos);
  if (G.hover) G.cursor = G.hover;
  const btn = buttons.find(b => pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h);
  G.hoverBtn = btn ? btn.id : null;
  canvas.style.cursor = btn && !btn.disabled ? 'pointer' : 'default';
  updateForecast();
});
canvas.addEventListener('pointerdown', (event) => {
  canvas.focus();
  const pos = canvasPos(event);
  const btn = [...buttons].reverse().find(b =>
    pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h);
  if (btn) { if (!btn.disabled) handleButton(btn.id); return; }
  handleTile(tileAtPos(pos));
});

function cycleHero() {
  const heroes = G.units.filter(u => u.side === 'player' && u.alive);
  if (!heroes.length) return;
  const idx = G.selected ? heroes.indexOf(G.selected) : -1;
  for (let i = 1; i <= heroes.length; i++) {
    const next = heroes[(idx + i) % heroes.length];
    if (!next.moved || !next.acted) { selectUnit(next); return; }
  }
  selectUnit(heroes[(idx + 1) % heroes.length]);
}

window.addEventListener('keydown', (event) => {
  const k = event.key.toLowerCase();
  if (k === 'tab') { event.preventDefault(); if (G.screen === 'battle') cycleHero(); return; }
  if (k === 'm') { setMuted(!isMuted()); return; }
  if (k === 'r' && G.screen !== 'title') { newCampaign(); return; }
  if (G.screen === 'title' && (k === 'enter' || k === ' ')) { event.preventDefault(); newCampaign(); return; }
  if (G.screen === 'intro' && (k === 'enter' || k === ' ')) { event.preventDefault(); handleButton('begin'); return; }
  if ((G.screen === 'victory' || G.screen === 'defeat') && k === 'enter') { newCampaign(); return; }
  if (G.screen !== 'battle') return;
  const arrows = { arrowup: [0, -1], w: null, arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0],
                   a: [-1, 0], d: [1, 0], s: [0, 1] };
  if (k === 'e') { endPlayerTurn(); return; }
  if (k === 'q' && G.selected && G.selected.side === 'player') { startAbility(G.selected); return; }
  if (k === 'w' && event.shiftKey) return;
  if (k === 'u') { handleButton('undo'); return; }
  if (k === 'escape') {
    if (showHelp) showHelp = false;
    else if (G.selected) selectUnit(G.selected);
    return;
  }
  if (k === 'enter' || k === ' ') { event.preventDefault(); handleTile(G.cursor); return; }
  if (k === 'w' && !event.ctrlKey && G.selected && G.phase === 'player') {
    // W doubles as wait only when a hero is mid-command; arrows/WASD move the cursor otherwise.
    if (G.mode === 'attack' || G.mode === 'ability' || G.mode === 'heal' || G.mode === 'aoe') {
      handleButton('wait'); return;
    }
  }
  const move = arrows[k];
  if (move) {
    event.preventDefault();
    G.cursor = { x: clamp(G.cursor.x + move[0], 0, COLS - 1), y: clamp(G.cursor.y + move[1], 0, ROWS - 1) };
    G.hover = G.cursor;
    updateForecast();
  }
});

// ------------------------------------------------------------------ loop
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  G.time += dt;
  if (G.bannerT > 0) G.bannerT -= dt;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 26);
  for (const u of G.units) if (u.flash > 0) u.flash = Math.max(0, u.flash - dt * 5);
  G.particles = G.particles.filter(p => {
    p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt;
    return p.t < p.life;
  });
  G.floaters = G.floaters.filter(f => { f.t += dt; return f.t < 1.35; });
  G.projectiles = G.projectiles.filter(p => {
    p.t += dt * 3.2;
    const t = clamp(p.t, 0, 1);
    p.x += (p.tx - p.x) * Math.min(1, dt * 9);
    p.y += (p.ty - p.y) * Math.min(1, dt * 9) - Math.sin(t * Math.PI) * dt * 60;
    if (p.kind !== 'arrow') {
      G.particles.push({ x: p.x, y: p.y, vx: (rng() - 0.5) * 40, vy: 30, life: 0.4, t: 0, color: '#ff9d3c', r: 3 });
    }
    return Math.abs(p.tx - p.x) + Math.abs(p.ty - p.y) > 12;
  });
  draw();
  requestAnimationFrame(frame);
}

// ------------------------------------------------- screenshot staging
// ?shot=title|battle|ability|boon poses a real, playable state for the
// entry screenshots (the same code paths a player reaches).
function stageShot() {
  if (!SHOT) return;
  if (SHOT === 'title') { loadMap(0, false); G.screen = 'title'; return; }
  if (SHOT === 'battle') {
    loadMap(0, false); G.screen = 'battle'; G.turn = 2;
    const sera = G.units[0], lio = G.units[1], ilya = G.units[2];
    sera.x = 4; sera.y = 3; sera.px = 4; sera.py = 3;
    lio.x = 3; lio.y = 1; lio.px = 3; lio.py = 1;
    ilya.x = 3; ilya.y = 5; ilya.px = 3; ilya.py = 5;
    const brute = G.units.find(u => u.cls === 'brute');
    brute.hp = 24;
    G.units.find(u => u.name === 'Vex').hp = 17;
    say('Sera holds the bridge — Lio has the shot from the woods.');
    say('Turn 2: the raiders close in on the ford.');
    selectUnit(sera);
    G.hover = { x: 6, y: 3 }; G.cursor = G.hover;
    return;
  }
  if (SHOT === 'ability') {
    loadMap(2, false); G.screen = 'battle'; G.turn = 4; G.kills = 11;
    const ilya = G.units[2], sera = G.units[0], ash = G.units[4];
    ilya.x = 5; ilya.y = 4; ilya.px = 5; ilya.py = 4;
    sera.x = 6; sera.y = 3; sera.px = 6; sera.py = 3; sera.hp = 21;
    ash.x = 7; ash.y = 5; ash.px = 7; ash.py = 5;
    const warlord = G.units.find(u => u.cls === 'warlord');
    warlord.hp = 34;
    say('Ilya readies Fireball — do not bunch up near the Warlord!');
    selectUnit(ilya);
    G.mode = 'aoe'; G.targets = [];
    G.hover = { x: 8, y: 4 }; G.cursor = G.hover;
    return;
  }
  if (SHOT === 'boon') {
    loadMap(0, false);
    G.kills = 5;
    for (const u of G.units.filter(u => u.side === 'enemy')) u.alive = false;
    G.units[0].hp = 19; G.units[4].hp = 12;
    G.boonChoices = [BOONS[0], BOONS[1], BOONS[3]];
    G.screen = 'boon';
    return;
  }
}

loadMap(0, false);
G.screen = 'title';
stageShot();
canvas.focus();
requestAnimationFrame(frame);
