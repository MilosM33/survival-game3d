import * as THREE from 'three';
import type { Game } from './game';
import { RAFT_STAGES } from './items';

export interface Objective {
  id: string;
  title: string;
  sub?: (g: Game) => string;
  target?: (g: Game) => THREE.Vector3 | null;
  done: (g: Game) => boolean;
}

const check = (ok: boolean, text: string) => `${ok ? '✓' : '○'} ${text}`;
const has = (g: Game, t: string) => g.structures.list.some((s) => s.type === t);

export const OBJECTIVES: Objective[] = [
  {
    id: 'wreck', title: 'Check the wreck',
    sub: () => 'The fuselage lies in the surf down the beach.',
    target: (g) => g.world.layout.fuselage,
    done: (g) => !!g.flags.sawWreck,
  },
  {
    id: 'salvage', title: 'Salvage what you can',
    sub: (g) => [
      check(!!g.flags['looted:w_backpack'], 'Find a backpack in the cabin'),
      check(!!g.flags['looted:w_snack1'], 'Search the galley cart'),
      check(!!g.flags['looted:w_cockpit'], 'Search the cockpit (further along the beach)'),
    ].join('\n'),
    target: (g) => (!g.flags['looted:w_backpack'] || !g.flags['looted:w_snack1'] ? g.world.layout.fuselage : g.world.layout.cockpit),
    done: (g) => !!(g.flags['looted:w_backpack'] && g.flags['looted:w_snack1'] && g.flags['looted:w_cockpit']),
  },
  {
    id: 'water', title: 'Find fresh water',
    sub: () => 'Seawater will only make you thirstier. Look inland, uphill from the beach.',
    target: (g) => g.world.layout.pond,
    done: (g) => !!g.flags.foundWater,
  },
  {
    id: 'night', title: 'Prepare for the night',
    sub: (g) => [
      check(g.inv.count('stone_axe') > 0 || g.inv.count('metal_axe') > 0 || has(g, 'lean_to'), 'Craft a stone axe (Tab)'),
      check(has(g, 'campfire'), 'Build a campfire'),
      check(has(g, 'lean_to') || has(g, 'shelter'), 'Build a lean-to'),
    ].join('\n'),
    done: (g) => has(g, 'campfire') && (has(g, 'lean_to') || has(g, 'shelter')),
  },
  {
    id: 'sleep', title: 'Survive the night',
    sub: (g) => (g.hour >= 18 || g.hour < 5 ? 'Light your fire and sleep in your lean-to.' : 'Keep gathering. Sleep in your lean-to after 18:00.'),
    target: (g) => g.structures.list.find((s) => s.type === 'lean_to' || s.type === 'shelter')?.pos ?? null,
    done: (g) => !!g.flags.slept,
  },
  {
    id: 'tools', title: 'Set up camp',
    sub: (g) => [
      check(has(g, 'workbench'), 'Build a workbench'),
      check(g.inv.count('spear') + g.inv.count('metal_spear') > 0 || !!g.flags.madeSpear, 'Craft a spear for fishing and defence'),
      check(has(g, 'rain_collector') || has(g, 'storage_box') || g.inv.count('cup_empty') + g.inv.count('cup_clean') + g.inv.count('cup_dirty') > 0, 'Make a water container or rain collector'),
    ].join('\n'),
    done: (g) => has(g, 'workbench') && (g.inv.count('spear') + g.inv.count('metal_spear') > 0 || !!g.flags.madeSpear),
  },
  {
    id: 'lookout', title: 'Climb the northern hill',
    sub: () => "The pilot's logbook mentions a view of the whole strait from up there.",
    target: (g) => g.world.layout.lookout,
    done: (g) => !!g.flags.lookout,
  },
  {
    id: 'raft', title: 'Build a raft at Raft Beach',
    sub: (g) => RAFT_STAGES.map((s, i) => check(g.raft.stage > i, s.name)).join('\n') + '\n' + check(g.inv.count('paddle') > 0, 'Paddle (workbench)'),
    target: (g) => g.world.layout.raftSite,
    done: (g) => g.raft.stage >= RAFT_STAGES.length && g.inv.count('paddle') > 0,
  },
  {
    id: 'cross', title: 'Sail to the tower island',
    sub: () => 'Launch in the morning: the wind blows toward the tower island from 08:00 to 16:00. Pack water and food.',
    target: (g) => (g.player.mode === 'raft' ? g.world.layout.landing : g.raft.at !== 'site' ? g.raft.pos : g.world.layout.raftSite),
    done: (g) => !!g.flags.island2,
  },
  {
    id: 'tower', title: 'Reach the radio tower',
    sub: () => 'The tower stands on the summit. The old research outpost is on the way up.',
    target: (g) => g.world.layout.peak,
    done: (g) => !!g.flags.atTower,
  },
  {
    id: 'power', title: 'Get the radio working',
    sub: (g) => {
      const T = g.tower;
      return [
        check(T.fuel >= 2, `Fuel the generator (${T.fuel}/2 jerrycans)`),
        check(T.fuse, 'Find and install a fuse'),
        check(T.running, 'Start the generator'),
        check(T.antenna, 'Climb the mast and splice the antenna cable'),
      ].join('\n');
    },
    target: (g) => {
      const T = g.tower;
      const L = g.world.layout;
      const have = g.inv.count('jerrycan');
      if (T.fuel + have < 2) {
        if (!g.flags['looted:jerry_dock']) return L.dockShed;
        if (!g.flags['looted:jerry_outpost']) return L.outpost;
      }
      if (T.fuel < 2) return L.generator;
      if (!T.fuse && !g.inv.count('fuse')) return g.inv.count('cave_key') ? L.outpost : g.flags.readOutpost ? L.cave : L.outpost;
      if (!T.running) return L.generator;
      if (!T.antenna) return L.tower;
      return null;
    },
    done: (g) => g.tower.running && g.tower.antenna,
  },
  {
    id: 'call', title: 'Call for help',
    sub: () => 'Use the radio in the operator hut. Find the right frequency.',
    target: (g) => g.world.layout.radioHut,
    done: (g) => !!g.flags.called,
  },
  {
    id: 'signal', title: 'Signal the helicopter at dawn',
    sub: (g) => [
      check(g.structures.list.some((s) => s.type === 'signal_fire' && s.pos.distanceTo(g.world.layout.helipad) < 28), 'Build a signal fire on the helipad'),
      check(g.tower.signalFireLit(), 'Have it burning at 06:00 (light it with a torch or lighter)'),
      `Helicopter due at 06:00, day ${Math.floor(Number(g.flags.heliAt ?? 0) / 24) + 1}`,
    ].join('\n'),
    target: (g) => g.world.layout.helipad,
    done: (g) => !!g.flags.heliLanded,
  },
  {
    id: 'board', title: 'Get to the helicopter',
    target: (g) => g.tower.heli.position,
    done: () => false,
  },
];

export class Quests {
  index = 0;

  constructor(private game: Game) {}

  get current() {
    return OBJECTIVES[Math.min(this.index, OBJECTIVES.length - 1)];
  }

  update() {
    let advanced = false;
    while (this.index < OBJECTIVES.length - 1 && OBJECTIVES[this.index].done(this.game)) {
      this.index++;
      advanced = true;
    }
    if (advanced) this.game.onObjective(this.current);
  }
}
