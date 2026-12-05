#!/usr/bin/env node

import { readFileSync } from 'node:fs';
import { parseQuantity, scaleRecipe } from 'po-vkusu-scaler';

const guideLanguages = ['en', 'ru', 'uk', 'es', 'pt', 'de', 'fr', 'it', 'pl', 'nl', 'sv', 'tr', 'hi', 'fil', 'id'];
const usage = `Usage:
  po-vkusu demo [servings|weight <number>]
  po-vkusu scale <servings|weight> <number> <recipe.json|->
  po-vkusu guide <language>

Weight is in grams. Decimal commas and dots are supported.
Use - to read the recipe JSON from standard input.
Guide languages: ${guideLanguages.join(', ')}.`;

function parseArguments(args) {
  if (args.length === 1 && args[0] === 'demo') {
    return { mode: 'servings', value: 3 };
  }
  const [command, mode, quantity, input] = args;
  if (!((command === 'demo' && args.length === 3) || (command === 'scale' && args.length === 4))) {
    throw new Error(usage);
  }
  if (mode !== 'servings' && mode !== 'weight') {
    throw new Error('Scale mode must be servings or weight.');
  }
  const value = parseQuantity(quantity);
  if (value === null) {
    throw new Error('Target quantity must be a positive decimal in the supported range.');
  }
  return { mode, value, input };
}

function readRecipe(input) {
  const source = input === undefined
    ? new URL('../examples/demo-recipe.json', import.meta.url)
    : input === '-' ? 0 : input;
  const text = readFileSync(source, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('Recipe input must contain valid JSON.', { cause: error });
  }
}

function main(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) {
    console.log(usage);
    return;
  }
  if (args[0] === 'guide') {
    const language = args[1];
    if (args.length !== 2 || !guideLanguages.includes(language)) {
      throw new Error(`Choose a guide language: ${guideLanguages.join(', ')}.`);
    }
    const guide = new URL(`../guides/${language}.txt`, import.meta.url);
    process.stdout.write(readFileSync(guide, 'utf8'));
    return;
  }
  const { mode, value, input } = parseArguments(args);
  const recipe = readRecipe(input);
  const scaled = scaleRecipe(recipe, { mode, value });
  console.log(JSON.stringify({ title: recipe.title, ...scaled }, null, 2));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
