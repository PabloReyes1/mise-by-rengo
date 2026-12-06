// RPT-050 Consumo teórico de insumos (Docs/12 §3.5, RF-137):
//   Σ (unidades vendidas × cantidad de la receta × (1 + merma)), en la unidad base del insumo.
// Cuenta el producto, sus modificadores y los componentes de combo (con sus modificadores), y los
// ítems cancelados después de listo (merma). Usa las recetas y costos vigentes: es teórico.
// Se calcula aquí y no en una vista porque las conversiones de unidades se encadenan (oz→g→kg),
// igual que en el costeo (recipes/costing.ts).
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { toDbId } from '../../core/ids.js';
import { unitFactor } from '../recipes/index.js';
import { inPeriod, sql, type Filters } from './query.js';

interface SoldItem {
  product_id: string;
  quantity: Prisma.Decimal;
  modifier_ids: string[];
  component_ids: string[];
  component_modifier_ids: string[];
}

export async function theoreticalUsage(db: PrismaClient, f: Filters) {
  const items = await db.$queryRaw<SoldItem[]>(sql`
    WITH used AS (
      SELECT item_id FROM semantic.sales_items WHERE ${inPeriod(f)}
      UNION ALL
      SELECT item_id FROM semantic.cancellations WHERE ${inPeriod(f)} AND after_ready
    )
    SELECT i.product_id, i.quantity,
      ARRAY(SELECT m.modifier_id::text FROM order_item_modifiers m WHERE m.order_item_id = i.id) AS modifier_ids,
      ARRAY(SELECT c.product_id::text FROM order_item_components c WHERE c.order_item_id = i.id) AS component_ids,
      ARRAY(SELECT x->>'modifierId' FROM order_item_components c, jsonb_array_elements(c.modifiers) x
            WHERE c.order_item_id = i.id) AS component_modifier_ids
    FROM order_items i JOIN used u ON u.item_id = i.id`);

  const [recipes, ingredients, units, conversions] = await Promise.all([
    db.recipe.findMany({ include: { lines: true } }),
    db.ingredient.findMany(),
    db.unit.findMany(),
    db.unitConversion.findMany(),
  ]);
  const recipeOf = new Map<string, (typeof recipes)[number]>();
  for (const r of recipes) {
    if (r.productId) recipeOf.set(r.productId, r);
    if (r.modifierId) recipeOf.set(r.modifierId, r);
  }
  const ingredientById = new Map(ingredients.map((i) => [i.id, i]));
  const unitCode = new Map(units.map((u) => [u.id, u.code]));

  // El componente de combo puede guardar el id de modificador de la API; las recetas, el de la base
  const asDb = (id: string) => (/^[0-9a-f-]{36}$/i.test(id) ? id : toDbId(id));

  const total = new Map<string, Prisma.Decimal>();
  let withoutRecipe = 0;
  let badUnits = 0;
  for (const item of items) {
    const owners = [
      item.product_id,
      ...item.component_ids,
      ...item.modifier_ids,
      ...item.component_modifier_ids.filter(Boolean).map(asDb),
    ];
    const found = owners.map((o) => recipeOf.get(o)).filter((r) => r !== undefined);
    if (found.length === 0) withoutRecipe++;
    for (const recipe of found) {
      for (const line of recipe.lines) {
        if (!line.ingredientId) continue; // sub-recetas: F2
        const ing = ingredientById.get(line.ingredientId);
        if (!ing) continue;
        const factor = unitFactor(conversions, line.unitId, ing.baseUnitId);
        if (!factor) {
          badUnits++;
          continue;
        }
        const qty = new Prisma.Decimal(item.quantity)
          .times(line.quantity)
          .times(factor)
          .times(new Prisma.Decimal(1).plus(line.wastePct.div(100)));
        total.set(ing.id, (total.get(ing.id) ?? new Prisma.Decimal(0)).plus(qty));
      }
    }
  }

  const rows = [...total]
    .map(([id, quantity]) => {
      const ing = ingredientById.get(id)!;
      return {
        ingredient: ing.name,
        category: ing.category,
        unit: unitCode.get(ing.baseUnitId) ?? '',
        quantity,
        cost: quantity.times(ing.currentUnitCost),
      };
    })
    .sort((a, b) => b.cost.comparedTo(a.cost));

  const notes: string[] = [];
  if (withoutRecipe > 0)
    notes.push(`${withoutRecipe} ítem(s) vendido(s) sin receta: no suman consumo.`);
  if (badUnits > 0)
    notes.push(
      `${badUnits} línea(s) de receta con una unidad que no se convierte a la del insumo.`,
    );
  return { rows, notes };
}
