import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeMeasuredYield, parseQuantity, recipeSchema, scaleRecipe } from 'po-vkusu-scaler';

const fixture = new URL('../examples/demo-recipe.json', import.meta.url);
const cli = fileURLToPath(new URL('../bin/po-vkusu.mjs', import.meta.url));
const recipe = () => JSON.parse(readFileSync(fixture, 'utf8'));

test('scales original amounts and preserves unknown amounts and fractional pieces', () => {
  const base = recipe();
  const scaled = scaleRecipe(base, { mode: 'servings', value: 3 });
  assert.equal(scaled.factor, 1.5);
  assert.equal(scaled.cookedGrams, 750);
  assert.equal(scaled.approximate, true);
  assert.equal(scaled.ingredients[0].scaledAmount, 450);
  assert.equal(scaled.ingredients[1].formatted, '1,5 шт');
  assert.equal(scaled.ingredients[2].scaledAmount, null);
  assert.equal(scaled.ingredients[2].formatted, 'по вкусу');
  assert.equal(scaled.warnings.length, 1);
  assert.deepEqual(base, recipe());
  assert.equal(scaleRecipe(base, { mode: 'servings', value: 2 }).approximate, false);
});

test('scales by accepted cooked weight and normalizes a measured yield', () => {
  const base = recipe();
  const scaled = scaleRecipe(base, { mode: 'weight', value: 250 });
  assert.equal(scaled.servings, 1);
  assert.equal(scaled.ingredients[1].scaledAmount, 0.5);
  assert.equal(normalizeMeasuredYield(750, 1.5), 500);
  base.cookedYield.kind = 'estimated';
  assert.equal(scaleRecipe(base, { mode: 'servings', value: 2 }).approximate, true);
  base.cookedYield.accepted = false;
  assert.throws(() => scaleRecipe(base, { mode: 'weight', value: 250 }), { code: 'missing_yield' });
});

test('returned servings and weight match the requested value, including at the limits', () => {
  const portions = { ...recipe(), baseServings: 19 };
  assert.equal(scaleRecipe(portions, { mode: 'servings', value: 100000 }).servings, 100000);

  const byWeight = recipe();
  byWeight.baseServings = null;
  byWeight.ingredients = byWeight.ingredients.slice(1);
  byWeight.cookedYield.grams = 11;
  assert.equal(scaleRecipe(byWeight, { mode: 'weight', value: 100000000 }).cookedGrams, 100000000);

  const fractional = { ...recipe(), baseServings: 0.1 };
  assert.equal(scaleRecipe(fractional, { mode: 'servings', value: 1.7 }).servings, 1.7);
});

test('scaling preserves exact whole pieces and genuine fractions close to a whole', () => {
  const base = recipe();
  base.ingredients[1].amount = 0.58;
  for (const request of [{ mode: 'servings', value: 100 }, { mode: 'weight', value: 25000 }]) {
    const piece = scaleRecipe(base, request).ingredients[1];
    assert.equal(piece.scaledAmount, 29);
    assert.equal(piece.formatted, '29 шт');
  }

  base.ingredients[1].amount = 0.9999999999999999;
  const piece = scaleRecipe(base, { mode: 'servings', value: 2 }).ingredients[1];
  assert.equal(piece.scaledAmount, 0.9999999999999999);
  assert.equal(piece.formatted, '0,9999999999999999 шт');

  base.baseServings = 0.7;
  base.ingredients[1].amount = 0.1;
  const scaledPiece = scaleRecipe(base, { mode: 'servings', value: 6.999999999999999 }).ingredients[1];
  assert.equal(scaledPiece.scaledAmount, 0.9999999999999999);
  assert.equal(scaledPiece.formatted, '0,9999999999999999 шт');
});

test('calculated amounts may reach the supported limit and cannot exceed it', () => {
  const base = recipe();
  base.baseServings = null;
  base.cookedYield.grams = 17;
  base.ingredients[0].amount = 170;
  const request = { mode: 'weight', value: 10000000 };
  assert.equal(scaleRecipe(base, request).ingredients[0].scaledAmount, 100000000);
  base.ingredients[0].amount = 170.0000001;
  assert.throws(() => scaleRecipe(base, request), { code: 'invalid_quantity' });
});

test('validates runtime requests and parses positive decimal quantities only', () => {
  const base = recipe();
  for (const request of [null, {}, { mode: 'volume', value: 2 }, { mode: 'weight', value: '2' }]) {
    assert.throws(() => scaleRecipe(base, request), { code: 'invalid_request' });
  }
  for (const value of [-1, 0, NaN, Infinity, 100001]) {
    assert.throws(() => scaleRecipe(base, { mode: 'servings', value }), { code: 'invalid_quantity' });
  }
  for (const text of ['', '0', '-0.5', 'Infinity', '1.2.3', '1e3', '100000001']) {
    assert.equal(parseQuantity(text), null, text);
  }
  assert.equal(parseQuantity(' 2,5 '), 2.5);
  assert.equal(parseQuantity('.5'), 0.5);
});

test('rejects duplicate ingredient IDs and invalid step references', () => {
  const base = recipe();
  assert.equal(recipeSchema.safeParse(base).success, true);
  assert.equal(recipeSchema.safeParse({ ...base, ingredients: [...base.ingredients, base.ingredients[0]] }).success, false);
  assert.equal(recipeSchema.safeParse({ ...base, steps: [{
    id: '44444444-4444-4444-8444-444444444444',
    text: 'Перемешать',
    ingredientIds: ['55555555-5555-4555-8555-555555555555'],
  }] }).success, false);
});

test('CLI demo uses the bundled fictional recipe', () => {
  const result = spawnSync(process.execPath, [cli, 'demo'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).ingredients[1].formatted, '1,5 шт');
});

test('CLI reads UTF-8 JSON with a BOM from stdin and accepts decimal commas', () => {
  const result = spawnSync(process.execPath, [cli, 'scale', 'servings', '2,5', '-'], {
    encoding: 'utf8', input: '\uFEFF' + JSON.stringify(recipe()),
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).factor, 1.25);
});

test('CLI reports invalid quantities and invalid JSON without giving a result', () => {
  for (const [args, input, message] of [
    [['demo', 'servings', '0'], '', /positive decimal/],
    [['demo', 'servings', '1e3'], '', /positive decimal/],
    [['demo', 'portions', '2'], '', /servings or weight/],
    [['scale', 'weight', '250', '-'], '{', /valid JSON/],
    [['scale', 'weight', '250', '-'], '[]', /expected object/],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, message);
  }
});

test('CLI help lists guide languages and unknown commands print usage to stderr', () => {
  const help = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /po-vkusu guide <language>/);
  assert.match(help.stdout, /Guide languages: en, ru, uk/);
  const unknown = spawnSync(process.execPath, [cli, 'unknown'], { encoding: 'utf8' });
  assert.equal(unknown.status, 1);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /Usage:/);
});

test('CLI reads each of the 15 allowlisted guides and rejects paths', () => {
  const languages = ['en', 'ru', 'uk', 'es', 'pt', 'de', 'fr', 'it', 'pl', 'nl', 'sv', 'tr', 'hi', 'fil', 'id'];
  for (const language of languages) {
    const output = spawnSync(process.execPath, [cli, 'guide', language], { encoding: 'utf8' });
    assert.equal(output.status, 0, output.stderr);
    const guide = readFileSync(new URL(`../guides/${language}.txt`, import.meta.url), 'utf8');
    assert.equal(output.stdout, guide, language);
    assert.ok(guide.trim(), language);
  }

  const path = spawnSync(process.execPath, [cli, 'guide', '../examples/demo-recipe.json'], { encoding: 'utf8' });
  assert.equal(path.status, 1);
  assert.equal(path.stdout, '');
  assert.match(path.stderr, /Choose a guide language/);
});
