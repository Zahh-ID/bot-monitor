import {test} from 'node:test';
import assert from 'node:assert/strict';
import {botCanFarmCrop, farmsForBotLevel} from '../lib/crop-levels.mjs';

const farms = [
  {id: 'lattice', world: 'LAT1', item_id: 8622},
  {id: 'doll', world: 'DOLL1', item_id: 8694},
  {id: 'monk', world: 'MONK1', item_id: 8700},
  {id: 'garland', world: 'GAR1', item_id: 8634},
  {id: 'corpse', world: 'COR1', item_id: 8706}
];

test('crop unlocks follow the published bot-level gates', () => {
  assert.equal(botCanFarmCrop(8622, 3), false);
  assert.equal(botCanFarmCrop(8622, 4), true);
  assert.equal(botCanFarmCrop(8694, 5), false);
  assert.equal(botCanFarmCrop(8694, 6), true);
  assert.equal(botCanFarmCrop(8700, 7), false);
  assert.equal(botCanFarmCrop(8700, 8), true);
  assert.equal(botCanFarmCrop(8634, 8), false);
  assert.equal(botCanFarmCrop(8634, 9), true);
  assert.equal(botCanFarmCrop(8706, 10), false);
  assert.equal(botCanFarmCrop(8706, 11), true);
  assert.equal(botCanFarmCrop(8670, 1), true);
});

test('level 4 and 5 bots only receive lattice among the gated crops', () => {
  assert.deepEqual(farmsForBotLevel(farms, 4).farms.map(f => f.id), ['lattice']);
  assert.deepEqual(farmsForBotLevel(farms, 5).farms.map(f => f.id), ['lattice']);
});

test('level 6 prefers white dolls and keeps lattice as fallback', () => {
  const reports = new Map([['DOLL1:8694', {trees: 100, ready: 20, growing: 80, observed_at: new Date(1000)}]]);
  const routed = farmsForBotLevel(farms, 6, reports, 1000);
  assert.deepEqual(routed.farms.map(f => f.id), ['doll', 'lattice']);
  assert.deepEqual(routed.farmGroups.map(group => group.map(f => f.id)), [['doll'], ['lattice']]);
});

test('above level 6 lattice is skipped while any white doll farm is ready', () => {
  const reports = new Map([
    ['DOLL1:8694', {trees: 100, ready: 20, growing: 80, observed_at: new Date(1000)}],
    ['MONK1:8700', {trees: 100, ready: 0, growing: 100, observed_at: new Date(1000), remaining_min_s: 40, remaining_max_s: 80}]
  ]);
  assert.deepEqual(farmsForBotLevel(farms, 7, reports, 1000).farms.map(f => f.id), ['doll']);
});

test('above level 6 lattice returns only when every white doll farm is not ready', () => {
  const reports = new Map([['DOLL1:8694', {trees: 100, ready: 2, growing: 98, observed_at: new Date(1000), remaining_min_s: 40, remaining_max_s: 80}]]);
  assert.deepEqual(farmsForBotLevel(farms, 8, reports, 1000).farms.map(f => f.id), ['lattice', 'doll', 'monk']);
});

test('higher crops stay gated and do not inherit the lattice fallback rule', () => {
  const reports = new Map([
    ['DOLL1:8694', {trees: 100, ready: 0, growing: 100, observed_at: new Date(1000), remaining_min_s: 40, remaining_max_s: 80}],
    ['MONK1:8700', {trees: 100, ready: 0, growing: 100, observed_at: new Date(1000), remaining_min_s: 40, remaining_max_s: 80}],
    ['GAR1:8634', {trees: 100, ready: 20, growing: 80, observed_at: new Date(1000)}],
    ['COR1:8706', {trees: 100, ready: 20, growing: 80, observed_at: new Date(1000)}]
  ]);
  assert.deepEqual(farmsForBotLevel(farms, 9, reports, 1000).farms.map(f => f.id), ['garland', 'lattice', 'doll', 'monk']);
  assert.deepEqual(farmsForBotLevel(farms, 9, reports, 1000).farmGroups.map(group => group.map(f => f.id)), [['garland'], ['lattice', 'doll', 'monk']]);
  assert.deepEqual(farmsForBotLevel(farms, 11, reports, 1000).farms.map(f => f.id), ['garland', 'corpse', 'lattice', 'doll', 'monk']);
  assert.deepEqual(farmsForBotLevel(farms, 11, reports, 1000).farmGroups.map(group => group.map(f => f.id)), [['garland'], ['corpse'], ['lattice', 'doll', 'monk']]);
});

test('unknown bot level still prefers garland then corpse without dropping other farms', () => {
  const routed = farmsForBotLevel(farms, undefined);
  assert.deepEqual(routed.farms.map(f => f.id), ['garland', 'corpse', 'lattice', 'doll', 'monk']);
  assert.deepEqual(routed.farmGroups.map(group => group.map(f => f.id)), [['garland'], ['corpse'], ['lattice', 'doll', 'monk']]);
});

test('corpse listed first still yields to garland', () => {
  const reversed = [
    {id: 'corpse', world: 'COR1', item_id: 8706},
    {id: 'lattice', world: 'LAT1', item_id: 8622},
    {id: 'garland', world: 'GAR1', item_id: 8634}
  ];
  const routed = farmsForBotLevel(reversed, undefined);
  assert.deepEqual(routed.farms.map(f => f.id), ['garland', 'corpse', 'lattice']);
  assert.deepEqual(routed.farmGroups.map(group => group.map(f => f.id)), [['garland'], ['corpse'], ['lattice']]);
});
