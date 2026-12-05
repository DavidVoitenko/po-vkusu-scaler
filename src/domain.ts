import { z } from 'zod';

const positive = (max: number) => z.number().finite().positive().max(max);
const nonempty = (max: number) => z.string().max(max).refine(value => value.trim().length > 0, 'Must not be empty');
const uuid = z.uuid();
const path = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/i);

const ingredientSchema = z.strictObject({
  id: uuid, name: nonempty(200), amount: positive(100000000).nullable(),
  unit: z.enum(['g', 'kg', 'ml', 'l', 'piece', 'tsp', 'tbsp', 'cup', 'pack']).nullable(),
  text: z.string().max(500).nullable(), group: z.string().max(100).nullable(), note: z.string().max(1000).nullable(),
}).superRefine((ingredient, ctx) => {
  if (ingredient.amount === null) {
    if (ingredient.unit !== null) ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Unknown amount cannot have a unit' });
    if (!ingredient.text?.trim()) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Unknown amount requires text' });
  } else if (ingredient.unit === null) ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Amount requires a unit' });
});
const stepSchema = z.strictObject({ id: uuid, text: nonempty(10000), ingredientIds: z.array(uuid).max(300) });

export const recipeSchema = z.strictObject({
  schemaVersion: z.literal(1), title: nonempty(200), description: z.string().max(10000).nullable(),
  category: z.string().max(100).nullable(), tags: z.array(z.string().max(50)).max(20),
  status: z.enum(['draft', 'ready']), baseServings: positive(100000).nullable(),
  cookedYield: z.strictObject({ grams: positive(100000000), kind: z.enum(['measured', 'estimated']), accepted: z.boolean() }).nullable(),
  ingredients: z.array(ingredientSchema).max(300), steps: z.array(stepSchema).max(200),
  source: z.strictObject({ kind: z.enum(['manual', 'notebook', 'import']), text: z.string().max(100000).nullable(), photoPaths: z.array(path).max(10) }),
  photoPath: path.nullable(), note: z.string().max(10000).nullable(),
}).superRefine((recipe, ctx) => {
  if (recipe.status === 'ready' && recipe.ingredients.length === 0) ctx.addIssue({ code: 'custom', path: ['ingredients'], message: 'Ready recipe needs an ingredient' });
  const ids = new Set<string>();
  recipe.ingredients.forEach((ingredient, i) => {
    const id = ingredient.id.toLowerCase();
    if (ids.has(id)) ctx.addIssue({ code: 'custom', path: ['ingredients', i, 'id'], message: 'Duplicate ingredient ID' });
    ids.add(id);
  });
  const stepIds = new Set<string>();
  recipe.steps.forEach((step, i) => {
    const id = step.id.toLowerCase();
    if (stepIds.has(id)) ctx.addIssue({ code: 'custom', path: ['steps', i, 'id'], message: 'Duplicate step ID' });
    stepIds.add(id);
    step.ingredientIds.forEach((ref, j) => {
      if (!ids.has(ref.toLowerCase())) ctx.addIssue({ code: 'custom', path: ['steps', i, 'ingredientIds', j], message: 'Unknown ingredient' });
    });
  });
});

export type RecipeContent = z.infer<typeof recipeSchema>;
export type Ingredient = z.infer<typeof ingredientSchema>;
export type RecipeStep = z.infer<typeof stepSchema>;
export type ScaleRequest = { mode: 'servings'; value: number } | { mode: 'weight'; value: number };

export class DomainError extends Error {
  constructor(public readonly code: string, message: string) { super(message); this.name = 'DomainError'; }
}

function checked(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new DomainError('invalid_quantity', 'Quantity must be positive and finite');
  return value;
}

/** Normalize a measurement to the original batch; for a different batch size the result is an estimate. */
export function normalizeMeasuredYield(actualGrams: number, factor: number): number {
  checked(actualGrams); checked(factor);
  const original = checked(actualGrams / factor);
  if (original > 100000000) throw new DomainError('invalid_quantity', 'Yield exceeds the supported limit');
  return original;
}

/** Parse a complete decimal quantity, accepting either decimal separator. */
export function parseQuantity(text: string): number | null {
  const value = text.trim();
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) return null;
  const number = Number(value.replace(',', '.'));
  return Number.isFinite(number) && number > 0 && number <= 100000000 ? number : null;
}

const labels: Record<NonNullable<Ingredient['unit']>, string> = {
  g: 'г', kg: 'кг', ml: 'мл', l: 'л', piece: 'шт', tsp: 'ч.л.', tbsp: 'ст.л.', cup: 'стакан', pack: 'уп',
};

function formatAmount(amount: number, unit: NonNullable<Ingredient['unit']>): string {
  let shown = Number(amount.toPrecision(unit === 'piece' ? 9 : 6));
  // Preserve a fractional piece when display rounding would turn it into a whole piece.
  if (unit === 'piece' && !Number.isInteger(amount) && Number.isInteger(shown)) shown = amount;
  return `${String(shown).replace('.', ',')} ${labels[unit]}`;
}

function bounded(value: number, max: number): number {
  checked(value);
  if (value > max) throw new DomainError('invalid_quantity', 'Calculated quantity exceeds the supported limit');
  return value;
}

function decimalParts(value: number) {
  const [mantissa, power] = value.toExponential().split('e');
  const digits = mantissa.replace('.', '');
  return { coefficient: BigInt(digits), exponent: Number(power) - digits.length + 1 };
}

function scaleDecimal(original: number, target: number, base: number): number {
  const amount = decimalParts(original);
  const requested = decimalParts(target);
  const reference = decimalParts(base);
  // Keep extra decimal digits for conversion back to a number after integer division.
  const places = 40;
  const coefficient = amount.coefficient * requested.coefficient * 10n ** BigInt(places) / reference.coefficient;
  const exponent = amount.exponent + requested.exponent - reference.exponent - places;
  return Number(`${coefficient}e${exponent}`);
}

export function scaleRecipe(content: RecipeContent, request: ScaleRequest) {
  // Stored content and requests can originate outside TypeScript.
  content = recipeSchema.parse(content);
  if (!request || typeof request !== 'object' || !['servings', 'weight'].includes(request.mode) ||
      Object.keys(request).some(key => key !== 'mode' && key !== 'value') || typeof request.value !== 'number') {
    throw new DomainError('invalid_request', 'Invalid scale request');
  }
  const target = bounded(request.value, request.mode === 'servings' ? 100000 : 100000000);
  let base: number;
  if (request.mode === 'servings') {
    if (content.baseServings === null) throw new DomainError('missing_servings', 'Base servings are required');
    base = content.baseServings;
  } else {
    if (!content.cookedYield?.accepted) throw new DomainError('missing_yield', 'An accepted cooked yield is required');
    base = content.cookedYield.grams;
  }
  const factor = checked(target / base);

  const scaleAmount = (original: number, max: number): number => {
    if (original === base) return bounded(target, max);

    const scaled = original * factor;
    const whole = Math.round(scaled);
    // Recalculate near a whole amount, where binary arithmetic can create or hide a fraction.
    if (whole > 0 && Number.isFinite(whole) && Math.abs(scaled - whole) <= 2 * Number.EPSILON * whole) {
      return bounded(scaleDecimal(original, target, base), max);
    }
    return bounded(scaled, max);
  };

  const warnings: string[] = [];
  const ingredients = content.ingredients.map(ingredient => {
    if (ingredient.amount === null) {
      warnings.push(`Неизвестное количество: ${ingredient.name}`);
      return { ...ingredient, scaledAmount: null, formatted: ingredient.text ?? '' };
    }
    const scaledAmount = scaleAmount(ingredient.amount, 100000000);
    return { ...ingredient, scaledAmount, formatted: formatAmount(scaledAmount, ingredient.unit!) };
  });
  const servings = content.baseServings === null ? null : scaleAmount(content.baseServings, 100000);
  if (content.cookedYield && !content.cookedYield.accepted) warnings.push('Выход блюда не подтверждён');
  const cookedGrams = content.cookedYield?.accepted ? scaleAmount(content.cookedYield.grams, 100000000) : null;
  const approximate = cookedGrams !== null && (content.cookedYield?.kind === 'estimated' || target !== base);
  return { factor, servings, cookedGrams, approximate, ingredients, warnings };
}
