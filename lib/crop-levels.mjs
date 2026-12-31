import {CROPS} from './catalog.mjs';
import {farmReadyEstimate} from './farm-claims.mjs';

export const CROP_MIN_LEVEL = {
  8622: 4,
  8623: 4,
  8694: 6,
  8695: 6,
  8700: 8,
  8701: 8,
  8634: 9,
  8635: 9,
  8706: 11,
  8707: 11
};

export const LATTICE_KEEP_THROUGH = 6;

function cropId(item) {
  return CROPS.find(c => c.id === item || c.seed === item)?.id || item;
}

export function isLattice(item) {
  return cropId(item) === 8622;
}

export function isDoll(item) {
  return cropId(item) === 8694;
}

export function isGarland(item) {
  return cropId(item) === 8634;
}

export function isCorpse(item) {
  return cropId(item) === 8706;
}

export function isPriorityCrop(item) {
  return isGarland(item) || isCorpse(item);
}

function uniqueFarms(farms) {
  const seen = new Set();
  const out = [];
  for (const farm of farms || []) {
    if (!farm?.id || seen.has(farm.id)) continue;
    seen.add(farm.id);
    out.push(farm);
  }
  return out;
}

export function prioritizeEndCrops(farms, farmGroups) {
  const ordered = uniqueFarms(farms);
  const groups = (farmGroups && farmGroups.length ? farmGroups : [ordered]).map(uniqueFarms);
  const garland = ordered.filter(farm => isGarland(farm.item_id));
  const corpse = ordered.filter(farm => isCorpse(farm.item_id));
  if (!garland.length && !corpse.length) return {farms: ordered, farmGroups: groups.filter(group => group.length)};
  const restFarms = ordered.filter(farm => !isPriorityCrop(farm.item_id));
  const restGroups = groups.map(group => group.filter(farm => !isPriorityCrop(farm.item_id))).filter(group => group.length);
  const priorityGroups = [];
  if (garland.length) priorityGroups.push(garland);
  if (corpse.length) priorityGroups.push(corpse);
  return {farms: [...garland, ...corpse, ...restFarms], farmGroups: [...priorityGroups, ...restGroups]};
}

export function applyCropPriority(assigned) {
  const farms = assigned.farms || [];
  const routed = prioritizeEndCrops(farms, assigned.farmGroups);
  return {...assigned, farms: routed.farms, farmGroups: routed.farmGroups};
}

export function cropMinLevel(item) {
  return CROP_MIN_LEVEL[item] ?? CROP_MIN_LEVEL[cropId(item)] ?? null;
}

export function botCanFarmCrop(item, level) {
  const min = cropMinLevel(item);
  if (min == null) return true;
  if (typeof level !== 'number') return true;
  return level >= min;
}

function farmReport(farm, reports) {
  return reports.get(farm.world + ':' + cropId(farm.item_id)) || null;
}

export function dollFarmsAvailable(farms, reports = new Map(), now = Date.now()) {
  return (farms || []).some(farm => {
    if (!isDoll(farm.item_id)) return false;
    const estimate = farmReadyEstimate(farmReport(farm, reports), now);
    return !estimate.known || estimate.eligible;
  });
}

export function farmsForBotLevel(farms, level, reports = new Map(), now = Date.now()) {
  const assigned = farms || [];
  if (typeof level !== 'number') {
    return prioritizeEndCrops(assigned, [assigned]);
  }
  const unlocked = assigned.filter(farm => botCanFarmCrop(farm.item_id, level));
  const dollsAvailable = dollFarmsAvailable(unlocked, reports, now);
  const lattice = unlocked.filter(farm => isLattice(farm.item_id));
  const others = unlocked.filter(farm => !isLattice(farm.item_id));
  if (level > LATTICE_KEEP_THROUGH && dollsAvailable) {
    return prioritizeEndCrops(others, [others]);
  }
  if (level >= 6 && dollsAvailable && lattice.length) {
    return prioritizeEndCrops([...others, ...lattice], [others, lattice]);
  }
  return prioritizeEndCrops(unlocked, [unlocked]);
}

export function applyBotLevel(assigned, level, reports = new Map(), now = Date.now()) {
  const routed = farmsForBotLevel(assigned.farms, level, reports, now);
  return {...assigned, farms: routed.farms, farmGroups: routed.farmGroups, bot_level: typeof level === 'number' ? level : assigned.bot_level};
}

export async function latestCropReports(control) {
  const reports = new Map();
  const scans = typeof control.db?.collection === 'function' ? control.db.collection((control.prefix || '') + 'farm_scans') : null;
  if (typeof scans?.find === 'function') {
    const rows = await scans.find({}).toArray();
    for (const row of rows || []) {
      const key = row._id || ((row.world && row.item_id) ? row.world + ':' + row.item_id : null);
      if (!key) continue;
      const prev = reports.get(key);
      if (!prev || +new Date(row.observed_at) > +new Date(prev.observed_at)) reports.set(key, row);
    }
  }
  return reports;
}
