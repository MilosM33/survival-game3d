// Item, tool and recipe definitions. Numbers follow the Survival Mechanics
// Spec v0.1 where it gives one; everything is tunable here in one place.

export type ItemKind = 'resource' | 'food' | 'drink' | 'tool' | 'medical' | 'quest' | 'part';

export interface FoodInfo { hunger: number; thirst: number; health: number; sickness?: number; becomes?: string }
export interface ToolInfo {
  type: 'axe' | 'knife' | 'spear' | 'pickaxe' | 'torch' | 'flare' | 'lighter' | 'firestarter';
  tier: number;
  damage: number;
  durability: number;
  reach?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  stack: number;
  icon: string; // emoji, rendered in the HUD; keeps the build asset-free
  desc: string;
  food?: FoodInfo;
  tool?: ToolInfo;
  /** For containers: how many drinks it holds when full */
  charges?: number;
  heal?: number;
}

const defs: ItemDef[] = [
  // resources
  { id: 'stick', name: 'Stick', kind: 'resource', stack: 20, icon: '🥢', desc: 'Kindling and tool handles.' },
  { id: 'stone', name: 'Stone', kind: 'resource', stack: 20, icon: '🪨', desc: 'For tools and fire rings.' },
  { id: 'fiber', name: 'Plant fiber', kind: 'resource', stack: 20, icon: '🌾', desc: 'Twist three into rope.' },
  { id: 'palm_leaf', name: 'Palm leaf', kind: 'resource', stack: 20, icon: '🌿', desc: 'Thatch for roofs and bedding.' },
  { id: 'log', name: 'Log', kind: 'resource', stack: 5, icon: '🪵', desc: 'Heavy. The raft needs a lot of these.' },
  { id: 'bamboo', name: 'Bamboo', kind: 'resource', stack: 20, icon: '🎋', desc: 'Light and strong. Good for a mast.' },
  { id: 'scrap', name: 'Metal scrap', kind: 'resource', stack: 20, icon: '🔩', desc: 'Torn from the plane. Limited supply.' },
  { id: 'cloth', name: 'Cloth', kind: 'resource', stack: 20, icon: '🧵', desc: 'From seats and luggage.' },
  { id: 'rope', name: 'Rope', kind: 'resource', stack: 20, icon: '🪢', desc: 'Lashes everything together.' },
  { id: 'hide', name: 'Animal hide', kind: 'resource', stack: 20, icon: '🟫', desc: 'Tough boar skin.' },
  { id: 'aloe', name: 'Aloe', kind: 'resource', stack: 20, icon: '🪴', desc: 'Soothing plant for poultices.' },
  { id: 'plank', name: 'Plank', kind: 'part', stack: 20, icon: '🟧', desc: 'Split from a log at the workbench.' },
  { id: 'nails', name: 'Nails', kind: 'part', stack: 40, icon: '📌', desc: 'Hammered out of scrap.' },
  { id: 'paddle', name: 'Paddle', kind: 'part', stack: 1, icon: '🛶', desc: 'Required to launch the raft.' },
  { id: 'sail', name: 'Sail', kind: 'part', stack: 1, icon: '⛵', desc: 'Catches the morning wind.' },

  // food
  { id: 'snack', name: 'Snack bar', kind: 'food', stack: 10, icon: '🍫', desc: 'Airline snack.', food: { hunger: 15, thirst: -2, health: 0 } },
  { id: 'water_bottle_sealed', name: 'Bottled water', kind: 'drink', stack: 5, icon: '💧', desc: 'Clean water from the galley.', food: { hunger: 0, thirst: 35, health: 0, becomes: 'bottle_empty' } },
  { id: 'coconut', name: 'Coconut', kind: 'food', stack: 10, icon: '🥥', desc: 'Drink, then eat. Leaves a shell.', food: { hunger: 10, thirst: 20, health: 0, becomes: 'coconut_shell' } },
  { id: 'coconut_shell', name: 'Coconut shell', kind: 'resource', stack: 10, icon: '🥣', desc: 'Craft into a cup.' },
  { id: 'berries', name: 'Blue berries', kind: 'food', stack: 20, icon: '🫐', desc: 'Safe to eat.', food: { hunger: 5, thirst: 3, health: 0 } },
  { id: 'red_berries', name: 'Red berries', kind: 'food', stack: 20, icon: '🍒', desc: 'They look tempting...', food: { hunger: 4, thirst: 2, health: -15, sickness: 1 } },
  { id: 'raw_fish', name: 'Raw fish', kind: 'food', stack: 10, icon: '🐟', desc: 'Better cooked.', food: { hunger: 8, thirst: 0, health: -5, sickness: 0.3 } },
  { id: 'cooked_fish', name: 'Cooked fish', kind: 'food', stack: 10, icon: '🍢', desc: 'Hot and filling.', food: { hunger: 25, thirst: 0, health: 5 } },
  { id: 'raw_meat', name: 'Raw boar meat', kind: 'food', stack: 10, icon: '🥩', desc: 'Risky raw.', food: { hunger: 10, thirst: 0, health: -10, sickness: 0.5 } },
  { id: 'cooked_meat', name: 'Cooked boar meat', kind: 'food', stack: 10, icon: '🍖', desc: 'A proper meal.', food: { hunger: 35, thirst: 0, health: 5 } },
  { id: 'raw_crab', name: 'Raw crab', kind: 'food', stack: 10, icon: '🦀', desc: 'Cook it first.', food: { hunger: 5, thirst: 0, health: -3, sickness: 0.3 } },
  { id: 'cooked_crab', name: 'Cooked crab', kind: 'food', stack: 10, icon: '🍤', desc: 'Sweet beach meat.', food: { hunger: 15, thirst: 0, health: 2 } },

  // drink containers
  { id: 'bottle_empty', name: 'Empty bottle', kind: 'resource', stack: 1, icon: '🍶', desc: 'Fill it at fresh water or a rain collector.' },
  { id: 'bottle_dirty', name: 'Bottle (unboiled)', kind: 'drink', stack: 1, icon: '🧪', charges: 2, desc: 'Boil at a campfire to be safe.', food: { hunger: 0, thirst: 25, health: 0, sickness: 0.3, becomes: 'bottle_empty' } },
  { id: 'bottle_clean', name: 'Bottle (clean)', kind: 'drink', stack: 1, icon: '🫙', charges: 2, desc: 'Safe drinking water.', food: { hunger: 0, thirst: 30, health: 0, becomes: 'bottle_empty' } },
  { id: 'cup_empty', name: 'Coconut cup', kind: 'resource', stack: 5, icon: '🥣', desc: 'Holds one drink.' },
  { id: 'cup_dirty', name: 'Cup (unboiled)', kind: 'drink', stack: 5, icon: '🥛', desc: 'Boil at a campfire.', food: { hunger: 0, thirst: 25, health: 0, sickness: 0.3, becomes: 'cup_empty' } },
  { id: 'cup_clean', name: 'Cup (clean)', kind: 'drink', stack: 5, icon: '🍵', desc: 'Safe drinking water.', food: { hunger: 0, thirst: 30, health: 0, becomes: 'cup_empty' } },

  // medical
  { id: 'bandage', name: 'Bandage', kind: 'medical', stack: 10, icon: '🩹', desc: 'Heals 15.', heal: 15 },
  { id: 'poultice', name: 'Herbal poultice', kind: 'medical', stack: 10, icon: '🌱', desc: 'Heals 30 and cures sickness.', heal: 30 },
  { id: 'first_aid', name: 'First aid kit', kind: 'medical', stack: 5, icon: '⛑️', desc: 'Heals 60 and cures sickness.', heal: 60 },

  // tools
  { id: 'knife', name: 'Pocket knife', kind: 'tool', stack: 1, icon: '🔪', desc: 'Cuts fiber, leaves and bamboo. Skins animals.', tool: { type: 'knife', tier: 1, damage: 8, durability: 120 } },
  { id: 'stone_axe', name: 'Stone axe', kind: 'tool', stack: 1, icon: '🪓', desc: 'Fells small trees.', tool: { type: 'axe', tier: 1, damage: 10, durability: 60 } },
  { id: 'stone_pickaxe', name: 'Stone pickaxe', kind: 'tool', stack: 1, icon: '⛏️', desc: 'Pries scrap off the wreck. Breaks boulders.', tool: { type: 'pickaxe', tier: 1, damage: 9, durability: 50 } },
  { id: 'spear', name: 'Wooden spear', kind: 'tool', stack: 1, icon: '🗡️', desc: 'Fishing and defence. Long reach.', tool: { type: 'spear', tier: 1, damage: 14, durability: 40, reach: 4 } },
  { id: 'metal_axe', name: 'Metal axe', kind: 'tool', stack: 1, icon: '🪓', desc: 'Twice as fast. Fells large trees.', tool: { type: 'axe', tier: 2, damage: 18, durability: 150 } },
  { id: 'machete', name: 'Machete', kind: 'tool', stack: 1, icon: '🔪', desc: 'Fast at fiber and bamboo.', tool: { type: 'knife', tier: 2, damage: 16, durability: 120 } },
  { id: 'metal_spear', name: 'Metal-tip spear', kind: 'tool', stack: 1, icon: '🔱', desc: 'Hits hard, long reach.', tool: { type: 'spear', tier: 2, damage: 22, durability: 100, reach: 4 } },
  { id: 'torch', name: 'Torch', kind: 'tool', stack: 5, icon: '🔥', desc: 'Light for about 2 in-game hours. Keeps dogs away.', tool: { type: 'torch', tier: 0, damage: 6, durability: 120 } },
  { id: 'flare_gun', name: 'Flare gun', kind: 'tool', stack: 1, icon: '🧨', desc: 'Scares animals away. Signals aircraft.', tool: { type: 'flare', tier: 0, damage: 40, durability: 2 } },
  { id: 'lighter', name: 'Lighter', kind: 'tool', stack: 1, icon: '🪔', desc: 'Lights fires. Limited uses.', tool: { type: 'lighter', tier: 0, damage: 0, durability: 20 } },
  { id: 'bow_drill', name: 'Bow drill', kind: 'tool', stack: 1, icon: '🏹', desc: 'Slow but reliable fire starter.', tool: { type: 'firestarter', tier: 0, damage: 0, durability: 10 } },

  // quest
  { id: 'logbook', name: "Pilot's logbook", kind: 'quest', stack: 1, icon: '📔', desc: 'Notes and a hand-drawn chart of the islands.' },
  { id: 'freq_note', name: 'Frequency card', kind: 'quest', stack: 1, icon: '📻', desc: 'EMERGENCY / GUARD: 121.5 MHz' },
  { id: 'blanket', name: 'Cabin blanket', kind: 'quest', stack: 1, icon: '🧣', desc: 'Halves the cold at night while carried.' },
  { id: 'jerrycan', name: 'Jerrycan of diesel', kind: 'quest', stack: 2, icon: '🛢️', desc: 'Fuel for a generator.' },
  { id: 'cave_key', name: 'Rusty key', kind: 'quest', stack: 1, icon: '🗝️', desc: 'Tagged "FUSE BOX".' },
  { id: 'fuse', name: 'Fuse', kind: 'quest', stack: 1, icon: '🔌', desc: 'A 30 A generator fuse.' },
];

export const ITEMS: Record<string, ItemDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

export function item(id: string): ItemDef {
  const d = ITEMS[id];
  if (!d) throw new Error(`Unknown item ${id}`);
  return d;
}

export type Station = 'hand' | 'campfire' | 'workbench';

export interface Recipe {
  id: string;
  out: string;
  count: number;
  station: Station;
  needs: Record<string, number>;
  /** Item that must be in the inventory but is not consumed */
  requires?: string[];
  time: number; // real seconds
  /** Replaces the first matching input instead of consuming it (boiling a container) */
  transform?: { from: string; to: string };
  unlock?: string; // story flag required
}

export const RECIPES: Recipe[] = [
  { id: 'rope', out: 'rope', count: 1, station: 'hand', needs: { fiber: 3 }, time: 1.5 },
  { id: 'stone_axe', out: 'stone_axe', count: 1, station: 'hand', needs: { stick: 2, stone: 1, rope: 1 }, time: 2.5 },
  { id: 'stone_pickaxe', out: 'stone_pickaxe', count: 1, station: 'hand', needs: { stick: 2, stone: 2, rope: 1 }, time: 2.5 },
  { id: 'spear', out: 'spear', count: 1, station: 'hand', needs: { stick: 2, fiber: 1 }, requires: ['knife'], time: 2 },
  { id: 'torch', out: 'torch', count: 1, station: 'hand', needs: { stick: 1, cloth: 1 }, time: 1 },
  { id: 'torch_leaf', out: 'torch', count: 1, station: 'hand', needs: { stick: 1, palm_leaf: 2 }, time: 1 },
  { id: 'bandage', out: 'bandage', count: 1, station: 'hand', needs: { cloth: 2 }, time: 1.5 },
  { id: 'poultice', out: 'poultice', count: 1, station: 'hand', needs: { aloe: 2, cloth: 1 }, time: 1.5 },
  { id: 'cup', out: 'cup_empty', count: 1, station: 'hand', needs: { coconut_shell: 1 }, requires: ['knife'], time: 1 },
  { id: 'bow_drill', out: 'bow_drill', count: 1, station: 'hand', needs: { stick: 2, rope: 1 }, time: 2 },

  { id: 'cook_fish', out: 'cooked_fish', count: 1, station: 'campfire', needs: { raw_fish: 1 }, time: 4 },
  { id: 'cook_meat', out: 'cooked_meat', count: 1, station: 'campfire', needs: { raw_meat: 1 }, time: 5 },
  { id: 'cook_crab', out: 'cooked_crab', count: 1, station: 'campfire', needs: { raw_crab: 1 }, time: 3 },
  { id: 'boil_bottle', out: 'bottle_clean', count: 1, station: 'campfire', needs: { bottle_dirty: 1 }, time: 4, transform: { from: 'bottle_dirty', to: 'bottle_clean' } },
  { id: 'boil_cup', out: 'cup_clean', count: 1, station: 'campfire', needs: { cup_dirty: 1 }, time: 3 },

  { id: 'metal_axe', out: 'metal_axe', count: 1, station: 'workbench', needs: { scrap: 3, log: 1, rope: 2 }, time: 4 },
  { id: 'machete', out: 'machete', count: 1, station: 'workbench', needs: { scrap: 2, stick: 1, cloth: 1 }, time: 4 },
  { id: 'metal_spear', out: 'metal_spear', count: 1, station: 'workbench', needs: { scrap: 1, spear: 1 }, time: 3 },
  { id: 'plank', out: 'plank', count: 2, station: 'workbench', needs: { log: 1 }, time: 2 },
  { id: 'nails', out: 'nails', count: 4, station: 'workbench', needs: { scrap: 1 }, time: 2 },
  { id: 'paddle', out: 'paddle', count: 1, station: 'workbench', needs: { plank: 2, rope: 1 }, time: 3, unlock: 'raftPlan' },
  { id: 'sail', out: 'sail', count: 1, station: 'workbench', needs: { cloth: 6, rope: 4, bamboo: 2 }, time: 6, unlock: 'raftPlan' },
];

export interface StructureDef {
  id: string;
  name: string;
  needs: Record<string, number>;
  desc: string;
  radius: number;
  unlock?: string;
}

export const STRUCTURES: StructureDef[] = [
  { id: 'campfire', name: 'Campfire', needs: { stone: 5, stick: 4 }, desc: 'Cook, boil water, stay warm. Burns 1 h per stick.', radius: 1.1 },
  { id: 'lean_to', name: 'Lean-to', needs: { stick: 6, log: 2, palm_leaf: 6 }, desc: 'Sleep and save. Rain cover.', radius: 1.6 },
  { id: 'shelter', name: 'Shelter', needs: { log: 8, palm_leaf: 10, rope: 4 }, desc: 'Sleep, save and stay warm. Survives storms.', radius: 2.4 },
  { id: 'workbench', name: 'Workbench', needs: { log: 4, rope: 2, stone: 4 }, desc: 'Metal tools, planks and raft parts.', radius: 1.3 },
  { id: 'rain_collector', name: 'Rain collector', needs: { stick: 3, cloth: 2 }, desc: 'Collects clean rain water.', radius: 0.9 },
  { id: 'storage_box', name: 'Storage box', needs: { log: 4, rope: 1 }, desc: '15 extra slots.', radius: 0.9 },
  { id: 'signal_fire', name: 'Signal fire', needs: { log: 10, palm_leaf: 6, torch: 1 }, desc: 'A big smoky fire aircraft can see.', radius: 1.6 },
];

export const RAFT_STAGES = [
  { name: 'Slipway', needs: { log: 4, stone: 6 } as Record<string, number>, desc: 'Log rails to launch from.' },
  { name: 'Hull', needs: { log: 12, rope: 8 }, desc: 'Lashed log floor. It floats.' },
  { name: 'Deck', needs: { plank: 6, nails: 12, rope: 4 }, desc: 'A flat deck with storage.' },
  { name: 'Mast and sail', needs: { log: 1, sail: 1, nails: 12, rope: 2 }, desc: 'Wind power for the crossing.' },
];
