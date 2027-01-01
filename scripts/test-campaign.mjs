// The campaign's strength table (src/difficulty.ts): every one of the 18 opponents has its own
// settings, from level 1 to level 6, in an order that does not go down. Whether each is stronger than the one before is measured
// by matches: `scripts/match-engines.mjs --mode climb`.
// Usage: node scripts/test-campaign.mjs   (npm run test:campaign)
import './ts-hooks.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { campaignDifficulty, difficulty } = await import('../src/difficulty.ts');
const { campaignOpponents, campaignStep, defaultCampaign } = await import('../src/campaign.ts');

// The real library: a new ordinary character would add an opponent, and two would then play alike.
const { animals } = JSON.parse(readFileSync(new URL('../public/piece-sets/animals/animals.json', import.meta.url), 'utf8'));
const state = defaultCampaign(animals);
const player = state.order[0];
const play = ({ options, limits, topMoves, topWindowCp }) => ({ options, limits, topMoves, topWindowCp });

const opponents = campaignOpponents(state, animals, player).map((a) => campaignStep(state, animals, player, a.id));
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
// Order: first the drawn rows (fewer lines and a narrower window = stronger), then Skill Level
// (higher skill and depth = stronger; with both equal, fewer lines to choose from).
rows.slice(1).forEach((d, i) => {
  const before = rows[i];
  const which = `opponent ${i + 2} after ${i + 1}`;
  if (d.topMoves > 1) {
    assert.ok(before.topMoves > 1, `${which}: a drawn row after a Skill Level row`);
    assert.ok(d.topMoves <= before.topMoves && d.topWindowCp <= before.topWindowCp, `${which}: draws from more moves`);
  } else if (before.topMoves === 1) {
    const [skill, skillBefore] = [d.options.skillLevel, before.options.skillLevel];
    assert.ok(skill >= skillBefore && d.limits.depth >= before.limits.depth, `${which}: lower skill or depth`);
    if (skill === skillBefore && d.limits.depth === before.limits.depth) {
      assert.ok((d.options.multiPv ?? 4) < (before.options.multiPv ?? 4), `${which}: not fewer lines`);
    }
  }
});
for (const x of [Number.NaN, -1, 0, 1, 3.3, 6, 99]) assert.ok(campaignDifficulty(x).limits.depth >= 1, `x = ${x}`);

console.log('campaign table: 18 opponents, all checks passed');
