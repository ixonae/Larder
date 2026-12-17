import {
  type BarSummary,
  hasRole,
  idSchema,
  isPantryCategoryKind,
  nameKey,
  PANTRY_INGREDIENT_NAME_MAX,
  type PantryIngredient,
  subtreeIds,
} from "@larder/shared";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Apple, Pencil, Plus, Trash2 } from "lucide-react";
import { type ChangeEvent, type JSX, type ReactNode, useMemo, useState } from "react";
import { z } from "zod";
import { categoryTreeQuery } from "@/api/categories.ts";
import { pantryCategoryIdsQuery, pantryListQuery, usePantryMutations } from "@/api/pantry.ts";
import { BarGate } from "@/components/bar-gate.tsx";
import { ChoiceMenu } from "@/components/choice-menu.tsx";
import { ClearFilters, NoMatches } from "@/components/clear-filters.tsx";
import { Combobox, optionPath } from "@/components/combobox.tsx";
import { ConfirmDialog } from "@/components/confirm-dialog.tsx";
import { ListFooter } from "@/components/list-footer.tsx";
import { SearchInput } from "@/components/search-input.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/states.tsx";
import { Thumbnail } from "@/components/thumbnail.tsx";
import { toast } from "@/components/toaster.tsx";
import { Button } from "@/components/ui/button.tsx";
import { categoryOptions } from "@/features/categories/category-options.tsx";
import { useDebouncedSearch } from "@/lib/debounced-search.ts";
import { onClosed } from "@/lib/dialog.ts";
import { IngredientSheet, type IngredientTarget } from "./ingredient-sheet.tsx";
import { StockToggle } from "./stock-toggle.tsx";

const AVAILABILITY: { value: boolean | undefined; label: string }[] = [
  { value: undefined, label: "All" },
  { value: true, label: "Available" },
  { value: false, label: "Out of stock" },
];

/** List filters live in the URL, so they survive a reload and going back. Bad values are dropped. */
export const pantrySearchSchema = z.object({
  q: z.string().max(PANTRY_INGREDIENT_NAME_MAX).optional().catch(undefined),
  category: idSchema.optional().catch(undefined),
  available: z.boolean().optional().catch(undefined),
});
type PantrySearch = z.infer<typeof pantrySearchSchema>;

const route = getRouteApi("/pantry");

export function PantryPage(): JSX.Element {
  return (
    <BarGate title="Pantry">
      {(bar: BarSummary): JSX.Element => <PantryView key={bar.id} bar={bar} />}
    </BarGate>
  );
}

/**
 * Ingredients grouped by category, headed by its path (just the name until the tree loads), groups
 * sorted by heading; items keep the API's name order.
 */
function byCategory(
  items: PantryIngredient[],
  paths: Map<string, string>,
): [string, { name: string; items: PantryIngredient[] }][] {
  const groups = new Map<string, { name: string; items: PantryIngredient[] }>();
  for (const item of items) {
    const name = paths.get(item.category_id) ?? item.category_name;
    const group = groups.get(item.category_id) ?? { name, items: [] };
    group.items.push(item);
    groups.set(item.category_id, group);
  }
  return [...groups.entries()].sort(([, a], [, b]) => a.name.localeCompare(b.name));
}

function PantryView({ bar }: Readonly<{ bar: BarSummary }>): JSX.Element {
  const canEdit = hasRole(bar.role, "editor");
  const search: PantrySearch = route.useSearch();
  const navigate = route.useNavigate();
  const setSearch = (patch: PantrySearch): Promise<void> =>
    navigate({ to: "/pantry", search: { ...search, ...patch }, replace: true });
  const [q, setQ] = useDebouncedSearch(search.q ?? "", (value) =>
    setSearch({ q: value || undefined }),
  );
  const query = search.q?.trim() || undefined;
  const filtering = search.category !== undefined || search.available !== undefined;
  const list = useInfiniteQuery(
    pantryListQuery(bar.id, {
      q: query,
      category_id: search.category,
      available: search.available,
    }),
  );
  const clearFilters = (): Promise<void> =>
    setSearch({ category: undefined, available: undefined });
  const clearAll = (): Promise<void> => {
    setQ("");
    return navigate({ to: "/pantry", search: {}, replace: true });
  };
  const { remove } = usePantryMutations(bar.id);
  const [target, setTarget] = useState<IngredientTarget>(null);
  const [deleting, setDeleting] = useState<PantryIngredient | null>(null);
  const tree = useQuery(categoryTreeQuery(bar.id));
  const categoryIds = useQuery(pantryCategoryIdsQuery(bar.id));
  const failed = [tree, categoryIds].find((result) => result.isError);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const { all, paths, categories } = useMemo(() => {
    const options = categoryOptions(tree.data ?? [], () => true);
    // A category's kind can change after ingredients were filed in it: keep those reachable.
    const used = new Set(categoryIds.data?.items);
    return {
      all: options.map(({ item }) => item),
      // Full paths ("Garnish › Citrus"), so same-named sub-categories stay apart.
      paths: new Map(options.map((option) => [option.value, optionPath(option)])),
      categories: options.filter(
        ({ item }) =>
          isPantryCategoryKind(item.kind) || used.has(item.id) || item.id === search.category,
      ),
    };
  }, [tree.data, categoryIds.data, search.category]);
  const groups = useMemo(() => byCategory(items, paths), [items, paths]);
  /** Clears the search and filters if they would hide a new ingredient; matches like the API. */
  const reveal = (created: PantryIngredient): void => {
    const { category, available } = search;
    const shown =
      nameKey(created.name).includes(nameKey(query ?? "")) &&
      (category === undefined || subtreeIds(all, category).has(created.category_id)) &&
      (available === undefined || available === (created.in_stock || created.always_available));
    if (!shown) void clearAll();
  };

  let content: ReactNode;
  // Earlier results stay on screen while new filters load; an empty list has nothing to keep.
  if (list.isPending || (list.isPlaceholderData && groups.length === 0)) {
    content = <LoadingState label="Loading the pantry…" />;
  } else if (list.isLoadingError) {
    content = (
      <ErrorState
        error={list.error}
        onRetry={(): ReturnType<typeof list.refetch> => list.refetch()}
      />
    );
  } else if (groups.length === 0) {
    content =
      query || filtering ? (
        <NoMatches title="No ingredients match" onClear={clearAll} />
      ) : (
        <EmptyState title="The pantry is empty">
          Add the fruit, eggs and other supplies you keep next to your bottles.
        </EmptyState>
      );
  } else {
    content = groups.map(([categoryId, group]) => {
      const heading = `pantry-${categoryId}`;
      return (
        <div key={categoryId} className="flex flex-col gap-2">
          <h2 id={heading} className="wrap-anywhere font-medium text-muted-foreground text-sm">
            {group.name}
          </h2>
          <ul
            aria-labelledby={heading}
            className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card shadow-xs"
          >
            {group.items.map((ingredient) => (
              <IngredientRow
                key={ingredient.id}
                barId={bar.id}
                ingredient={ingredient}
                canEdit={canEdit}
                onEdit={(): void => setTarget(ingredient)}
                onDelete={(): void => setDeleting(ingredient)}
              />
            ))}
          </ul>
        </div>
      );
    });
  }

  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-3xl">Pantry</h1>
        {canEdit && (
          <Button onClick={(): void => setTarget("new")}>
            <Plus aria-hidden />
            Add ingredient
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <SearchInput
          className="lg:min-w-56 lg:flex-1"
          aria-label="Search pantry"
          placeholder="Search pantry"
          maxLength={PANTRY_INGREDIENT_NAME_MAX}
          value={q}
          onChange={(event: ChangeEvent<HTMLInputElement>): void => setQ(event.currentTarget.value)}
        />
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Combobox
            pill="Category"
            clearLabel="All categories"
            fallbackLabel={tree.isPending ? "Loading…" : "Unavailable"}
            searchPlaceholder="Search categories"
            value={search.category}
            options={categories}
            onChange={(value: string): Promise<void> => setSearch({ category: value || undefined })}
          />
          <ChoiceMenu
            label="Availability"
            options={AVAILABILITY}
            initial={undefined}
            value={search.available}
            onChange={(available: boolean | undefined): Promise<void> => setSearch({ available })}
          />
          {filtering && <ClearFilters onClear={clearFilters} />}
        </div>
      </div>
      {failed && (
        <ErrorState
          error={failed.error}
          onRetry={(): ReturnType<typeof failed.refetch> => failed.refetch()}
        />
      )}

      {content}
      <ListFooter list={list} />

      <IngredientSheet
        barId={bar.id}
        target={target}
        onCreated={reveal}
        onClose={(): void => setTarget(null)}
      />
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={onClosed((): void => setDeleting(null))}
          title={`Delete ${deleting.name}?`}
          description="This cannot be undone."
          onConfirm={async (): Promise<void> => {
            await remove.mutateAsync(deleting.id);
            toast(`Deleted ${deleting.name}`);
          }}
        />
      )}
    </section>
  );
}

function IngredientRow({
  barId,
  ingredient,
  canEdit,
  onEdit,
  onDelete,
}: Readonly<{
  barId: string;
  ingredient: PantryIngredient;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}>): JSX.Element {
  return (
    <li className="flex items-center gap-2 p-3">
      <Thumbnail
        imageId={ingredient.image_id}
        artworkKey={ingredient.image_artwork_key}
        icon={Apple}
      />
      <p className="min-w-0 flex-1 wrap-anywhere font-medium">{ingredient.name}</p>
      <StockToggle barId={barId} ingredient={ingredient} canEdit={canEdit} />
      {canEdit && (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Edit ${ingredient.name}`}
            onClick={onEdit}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${ingredient.name}`}
            onClick={onDelete}
          >
            <Trash2 aria-hidden />
          </Button>
        </>
      )}
    </li>
  );
}
