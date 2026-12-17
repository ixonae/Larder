import {
  type CreatePantryIngredient,
  type ListPantryIngredientsQuery,
  MAX_PAGE_LIMIT,
  type Page,
  type PantryCategoryIds,
  type PantryIngredient,
  type UpdatePantryIngredient,
} from "@larder/shared";
import {
  type InfiniteData,
  infiniteQueryOptions,
  keepPreviousData,
  noop,
  type Query,
  queryOptions,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api, unwrap } from "./client.ts";
import { patchQueries } from "./query-cache.ts";
import type { ApiInfiniteQueryOptions, ApiQueryOptions } from "./query-options.ts";
import { stockMeta } from "./stock.ts";

const bar: (typeof api.api.bars)[":barId"] = api.api.bars[":barId"];

type PantryFilters = Omit<ListPantryIngredientsQuery, "cursor" | "limit"> & { limit?: number };

export const pantryKey = (barId: string) => ["bars", barId, "pantry"] as const;
const pantryListKey = (barId: string) => [...pantryKey(barId), "list"] as const;

export const pantryCategoryIdsQuery = (
  barId: string,
): ApiQueryOptions<PantryCategoryIds, string[]> =>
  queryOptions({
    queryKey: [...pantryKey(barId), "category-ids"],
    queryFn: async () =>
      unwrap(await bar["pantry-ingredients"]["category-ids"].$get({ param: { barId } })),
  });

/** Pantry ingredients sorted by name. The Pantry screen uses larger pages than the recipe picker. */
export const pantryListQuery = (
  barId: string,
  filters: PantryFilters,
): ApiInfiniteQueryOptions<PantryIngredient, string, (string | PantryFilters)[]> =>
  infiniteQueryOptions({
    queryKey: [...pantryListKey(barId), filters],
    queryFn: async ({ pageParam, signal }: { pageParam: string; signal: AbortSignal }) => {
      const query = {
        limit: String(filters.limit ?? MAX_PAGE_LIMIT),
        cursor: pageParam || undefined,
        q: filters.q,
        category_id: filters.category_id,
        available: filters.available?.toString(),
      };
      return unwrap(
        await bar["pantry-ingredients"].$get({ param: { barId }, query }, { init: { signal } }),
      );
    },
    placeholderData: keepPreviousData,
    initialPageParam: "",
    getNextPageParam: (last: Page<PantryIngredient>) => last.next_cursor ?? undefined,
  });

const patchIngredient = async (
  barId: string,
  id: string,
  json: UpdatePantryIngredient,
): Promise<PantryIngredient> =>
  unwrap(await bar["pantry-ingredients"][":id"].$patch({ param: { barId, id }, json }));

/** Create, update and delete from the sheet; each refreshes the bar's pantry queries. */
export function usePantryMutations(barId: string): {
  create: UseMutationResult<PantryIngredient, Error, CreatePantryIngredient>;
  update: UseMutationResult<PantryIngredient, Error, { id: string; json: UpdatePantryIngredient }>;
  remove: UseMutationResult<unknown, Error, string>;
} {
  const queryClient = useQueryClient();
  const onSuccess = (): Promise<void> =>
    queryClient.invalidateQueries({ queryKey: pantryKey(barId) });
  return {
    create: useMutation({
      meta: stockMeta(barId),
      mutationFn: async (json: CreatePantryIngredient) =>
        unwrap(await bar["pantry-ingredients"].$post({ param: { barId }, json })),
      onSuccess,
    }),
    update: useMutation({
      meta: stockMeta(barId),
      mutationFn: ({ id, json }: { id: string; json: UpdatePantryIngredient }) =>
        patchIngredient(barId, id, json),
      onSuccess,
    }),
    remove: useMutation({
      meta: stockMeta(barId),
      mutationFn: async (id: string) =>
        unwrap(await bar["pantry-ingredients"][":id"].$delete({ param: { barId, id } })),
      onSuccess,
    }),
  };
}

type ListData = InfiniteData<Page<PantryIngredient>, string>;

/**
 * The one-tap stock toggle. The answer is written straight into the cached list, so a tap costs no
 * refetch of every page. Availability filters are refreshed because the ingredient can enter or
 * leave their result set. Restart interrupted reads even if they already had cached pages, and then
 * load the next page again if that is what was interrupted.
 */
export function useSetPantryStock(
  barId: string,
): UseMutationResult<PantryIngredient, Error, { id: string; in_stock: boolean }> {
  const queryClient = useQueryClient();
  return useMutation({
    meta: stockMeta(barId),
    mutationFn: ({ id, in_stock }: { id: string; in_stock: boolean }) =>
      patchIngredient(barId, id, { in_stock }),
    onSuccess: async (saved: PantryIngredient) => {
      const queryKey = pantryListKey(barId);
      const interrupted = queryClient.getQueryCache().findAll({
        queryKey,
        predicate: (query: Query) => query.state.fetchStatus !== "idle",
      });
      const loadingMore = interrupted.filter(
        ({ state }) => state.fetchMeta?.fetchMore?.direction === "forward",
      );
      // Any request already on its way (window focus, a new filter) may hold pre-tap data: drop it
      // so it cannot land over this answer.
      await queryClient.cancelQueries({ queryKey });
      patchQueries<ListData>(queryClient, queryKey, (list) => ({
        ...list,
        pages: list.pages.map((page) => ({
          ...page,
          items: page.items.map((i) => (i.id === saved.id ? saved : i)),
        })),
      }));
      await queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      await queryClient.refetchQueries({
        queryKey,
        type: "active",
        predicate: (query: Query) =>
          interrupted.includes(query) ||
          (query.queryKey.at(-1) as PantryFilters).available !== undefined,
      });
      for (const query of loadingMore) {
        // Not awaited, and a failure shows under the list: the stock itself is already saved.
        if (query.isActive() && query.state.status === "success")
          void query
            .fetch(undefined, { meta: { fetchMore: { direction: "forward" } } })
            .catch(noop);
      }
    },
  });
}
