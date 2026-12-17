import { and, eq, exists, getTableColumns, or, type SQL, sql } from "drizzle-orm";
import type { SQLiteSelect } from "drizzle-orm/sqlite-core";
import type { Executor } from "../../db/client.ts";
import { byName } from "../../db/cursor.ts";
import {
  cocktailIngredientAlternatives as alternatives,
  categories,
  cocktails,
  cocktailIngredients as ingredients,
  pantryIngredients,
  products,
} from "../../db/schema/index.ts";

const {
  bar_id: _lineBar,
  created_by: _lineAuthor,
  created_at: _lineCreated,
  updated_at: _lineUpdated,
  cocktail_id: _cocktail,
  ...lineColumns
} = getTableColumns(ingredients);
const {
  bar_id: _altBar,
  created_by: _altAuthor,
  created_at: _altCreated,
  updated_at: _altUpdated,
  ...alternativeColumns
} = getTableColumns(alternatives);
const inCocktail = (barId: string, id: string): SQL | undefined =>
  and(eq(ingredients.bar_id, barId), eq(ingredients.cocktail_id, id));
/** One JSON parameter, so a filtered list of every cocktail stays within SQLite's bind limit. */
const inCocktails = (barId: string, ids: string[]): SQL | undefined =>
  and(
    eq(ingredients.bar_id, barId),
    sql`${ingredients.cocktail_id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
type SourceField = "category_id" | "product_id" | "pantry_ingredient_id";
type SourceFields = { source_category_id: string; name: string; product_abv: number | null };
type UnselectedAudit = "bar_id" | "created_by" | "created_at" | "updated_at";
type IngredientRow = Omit<typeof ingredients.$inferSelect, UnselectedAudit> & SourceFields;
export type AlternativeRow = Omit<typeof alternatives.$inferSelect, UnselectedAudit> & SourceFields;

export type NewLine = typeof ingredients.$inferInsert;
export type NewAlternative = typeof alternatives.$inferInsert;

export function deleteIngredients(db: Executor, barId: string, id: string): void {
  db.delete(ingredients).where(inCocktail(barId, id)).run();
}

export function insertIngredient(db: Executor, input: NewLine): string {
  return db.insert(ingredients).values(input).returning({ id: ingredients.id }).get().id;
}

export function insertAlternative(db: Executor, input: NewAlternative): void {
  db.insert(alternatives).values(input).run();
}

type SourceTable = typeof ingredients | typeof alternatives;

const sourceCategoryId = (source: SourceTable): SQL<string> =>
  sql<string>`coalesce(${source.category_id}, ${products.category_id}, ${pantryIngredients.category_id})`;

const sourceFields = (
  source: SourceTable,
): { source_category_id: SQL<string>; name: SQL<string>; product_abv: typeof products.abv } => ({
  source_category_id: sourceCategoryId(source),
  name: sql<string>`coalesce(${categories.name}, ${products.name}, ${pantryIngredients.name})`,
  product_abv: products.abv,
});

// biome-ignore lint/nursery/useExplicitType: Drizzle infers the result shape and nullability from the selected fields and joins.
function joinSources<T extends SQLiteSelect>(query: T, source: SourceTable) {
  return query
    .leftJoin(
      categories,
      and(eq(categories.bar_id, source.bar_id), eq(categories.id, source.category_id)),
    )
    .leftJoin(products, and(eq(products.bar_id, source.bar_id), eq(products.id, source.product_id)))
    .leftJoin(
      pantryIngredients,
      and(
        eq(pantryIngredients.bar_id, source.bar_id),
        eq(pantryIngredients.id, source.pantry_ingredient_id),
      ),
    );
}

export function listIngredients(
  db: Executor,
  barId: string,
  cocktailIds: string[],
): IngredientRow[] {
  const rows = db
    .select({ ...lineColumns, cocktail_id: ingredients.cocktail_id, ...sourceFields(ingredients) })
    .from(ingredients)
    .$dynamic();
  return joinSources(rows, ingredients)
    .where(inCocktails(barId, cocktailIds))
    .orderBy(ingredients.position)
    .all();
}

export function usesCategories(db: Executor, barId: string, categoryIds: string[]): SQL {
  const lines = db.select({ id: ingredients.id }).from(ingredients).$dynamic();
  return exists(
    joinSources(lines, ingredients).where(
      and(
        eq(ingredients.bar_id, barId),
        eq(ingredients.cocktail_id, cocktails.id),
        eq(ingredients.preparation_only, false),
        // One parameter keeps large subtrees within SQLite's bind limit.
        sql`${sourceCategoryId(ingredients)} IN (SELECT value FROM json_each(${JSON.stringify(categoryIds)}))`,
      ),
    ),
  );
}

/** An ingredient line that names the item itself or as one of its substitutes. */
function namesSource(db: Executor, barId: string, field: SourceField, id: string): SQL | undefined {
  const substitutes = db
    .select({ id: alternatives.id })
    .from(alternatives)
    .where(
      and(
        eq(alternatives.bar_id, barId),
        eq(alternatives.ingredient_id, ingredients.id),
        eq(alternatives[field], id),
      ),
    );
  return or(eq(ingredients[field], id), exists(substitutes));
}

export function usesBottle(db: Executor, barId: string, productId: string): SQL {
  return exists(
    db
      .select({ id: ingredients.id })
      .from(ingredients)
      .where(
        and(
          eq(ingredients.bar_id, barId),
          eq(ingredients.cocktail_id, cocktails.id),
          eq(ingredients.preparation_only, false),
          namesSource(db, barId, "product_id", productId),
        ),
      ),
  );
}

export function listAlternatives(
  db: Executor,
  barId: string,
  cocktailIds: string[],
): AlternativeRow[] {
  const rows = db
    .select({ ...alternativeColumns, ...sourceFields(alternatives) })
    .from(alternatives)
    .innerJoin(
      ingredients,
      and(
        eq(alternatives.bar_id, ingredients.bar_id),
        eq(alternatives.ingredient_id, ingredients.id),
      ),
    )
    .$dynamic();
  return joinSources(rows, alternatives)
    .where(inCocktails(barId, cocktailIds))
    .orderBy(alternatives.position)
    .all();
}

export function listIngredientUsage(
  db: Executor,
  barId: string,
  field: SourceField,
  id: string,
): { id: string; name: string }[] {
  const lines = db
    .select({ id: ingredients.id })
    .from(ingredients)
    .where(
      and(
        eq(ingredients.bar_id, barId),
        eq(ingredients.cocktail_id, cocktails.id),
        namesSource(db, barId, field, id),
      ),
    );
  return db
    .select({ id: cocktails.id, name: cocktails.name })
    .from(cocktails)
    .where(and(eq(cocktails.bar_id, barId), exists(lines)))
    .orderBy(...byName(sql`larder_name_key(${cocktails.name})`, cocktails.id))
    .all();
}
