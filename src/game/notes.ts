// Written lore found in the world.

export const NOTES: Record<string, { title: string; body: string }> = {
  logbook: {
    title: "Pilot's logbook",
    body: `Charter N-4417, island hopper. Fuel checks, weather, the usual.

Last page, in a hurry:
"Left engine running hot again. If we ever have to put down out here, remember the old weather station on the big island to the north. Its tower still has a radio, and there's a helipad on top. Coast guard listens on guard frequency day and night.

You can see the whole strait from the hill north of the small island. On a clear day you can see the tower too."

A rough chart is sketched below: a small island, a wide strait, and a bigger island with a mast drawn on its peak.`,
  },
  freq_note: {
    title: 'Laminated card',
    body: `EMERGENCY PROCEDURES
Ditching: brace, exit over wing.
Distress: MAYDAY x3, position, souls on board.

GUARD / EMERGENCY: 121.5 MHz`,
  },
  fishing: {
    title: 'Weathered note',
    body: `Gone back to the mainland for the season. Left the crate, take what you need.

If you're stuck here: the morning wind blows north, toward the big island, until about four in the afternoon. After that it turns and pushes everything back here. Sail early or don't sail.

Watch for the shark in the strait. A sharp stick on the nose sends him off for a while.`,
  },
  outpost: {
    title: 'Research log, Station 7',
    body: `Day 212. Funding pulled. We leave on the supply boat tomorrow.

Generator up at the summit is drained, both spare cans are down here and at the dock shed. Somebody took the summit fuse out so it wouldn't get run dry by kids from the mainland. It's in the fuse box here, locked. Marco has the key.

Marco went to the cave on the east side to check the bat counts three days ago and hasn't come back. Search party says the cave is pitch black past the entrance. Bring a light.

Antenna cable on the mast snapped in the last storm. Needs splicing up top (rope and some scrap for a clamp).`,
  },
  operator: {
    title: 'Operator logbook',
    body: `Generator: 2 cans fill it. Check the fuse before starting.
Antenna: climb the mast, rest on the platforms, splice the feed line if the signal is dead.

Emergency traffic goes on the international guard channel, the one printed on every pilot's emergency card. Coast guard helicopters fly from the mainland at first light, around 06:00.

Mark the pad with a big fire so they can find it.`,
  },
};

export const TIPS = [
  'Thirst drains fastest. Fresh water is inland; seawater makes it worse.',
  'Unboiled water and raw meat can make you sick. Boil and cook at a campfire.',
  'Nights are cold and dark. Stay near a fire, carry a torch, and sleep in a shelter.',
  'Sleeping in a lean-to or shelter saves the game and sets your wake-up point.',
  'Feral dogs roam at night. Fire and torches keep them back.',
  'Red berries are poisonous. Blue ones are safe.',
  'Metal scrap is limited: the wreck is your only real source.',
  'A workbench unlocks metal tools, planks, nails and raft parts.',
];
