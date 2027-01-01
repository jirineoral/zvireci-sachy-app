// The campaign's strength table (src/difficulty.ts): every one of the 18 opponents has its own
// settings, from level 1 to level 6. Whether each is stronger than the one before is measured
// by matches: `scripts/match-engines.mjs --mode climb`.
// Usage: node scripts/test-campaign.mjs   (npm run test:campaign)
import './ts-hooks.mjs';
import assert from 'node:assert/strict';

const { campaignDifficulty, difficulty } = await import('../src/difficulty.ts');
const { campaignStep, defaultCampaign, DEFAULT_ORDER } = await import('../src/campaign.ts');

const animals = DEFAULT_ORDER.map((id) => ({ id, name: id }));
const state = defaultCampaign(animals);
const player = DEFAULT_ORDER[0];
const play = ({ options, limits, topMoves, topWindowCp }) => ({ options, limits, topMoves, topWindowCp });

const opponents = DEFAULT_ORDER.slice(1).map((id) => campaignStep(state, animals, player, id));
assert.equal(opponents.length, 18);
assert.deepEqual(opponents.map((s) => s.index), [...Array(18).keys()]);
const rows = opponents.map((s) => campaignDifficulty(s.x));

assert.deepEqual(play(rows[0]), play(difficulty(1)), 'the first opponent is level 1');
assert.deepEqual(play(rows[17]), play(difficulty(6)), 'the last opponent is level 6');
// The thinking time alone does not make an opponent stronger: the depth ends the search first.
const strength = (d) => JSON.stringify([d.options, d.limits.depth, d.topMoves, d.topWindowCp]);
assert.equal(new Set(rows.map(strength)).size, 18, 'no two opponents play alike');
for (const d of rows) {
  assert.ok(d.level >= 1 && d.level <= 6);
  if (d.topMoves > 1) assert.equal(d.options.multiPv, d.topMoves);
}
for (const x of [Number.NaN, -1, 0, 1, 3.3, 6, 99]) assert.ok(campaignDifficulty(x).limits.depth >= 1, `x = ${x}`);

console.log('campaign table: 18 opponents, all checks passed');
