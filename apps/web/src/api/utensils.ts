import {
  type CreateUtensil,
  MAX_PAGE_LIMIT,
  type Page,
  type UpdateUtensil,
  type Utensil,
  type UtensilKind,
} from "@larder/shared";
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  type UseMutationResult,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { api, unwrap } from "./client.ts";
import { collectPages } from "./pagination.ts";
import type { ApiInfiniteQueryOptions, ApiQueryOptions } from "./query-options.ts";

const bar: (typeof api.api.bars)[":barId"] = api.api.bars[":barId"];

type UtensilFilters = { q?: string; kind?: UtensilKind };

const fetchUtensilPage = (
  barId: string,
  query: UtensilFilters & { limit: string; cursor?: string },
  signal: AbortSignal,
): Promise<Page<Utensil>> =>
  bar.utensils.$get({ param: { barId }, query }, { init: { signal } }).then(unwrap);

export const utensilsKey = (barId: string) => ["bars", barId, "utensils"] as const;

/** Matching utensils, sorted by name and paged before grouping on the screen. */
export const utensilListQuery = (
  barId: string,
  filters: UtensilFilters,
): ApiInfiniteQueryOptions<Utensil, string, (string | UtensilFilters)[]> =>
  infiniteQueryOptions({
    queryKey: [...utensilsKey(barId), "list", filters],
    queryFn: ({ pageParam, signal }: { pageParam: string; signal: AbortSignal }) =>
      fetchUtensilPage(
        barId,
        { ...filters, limit: String(MAX_PAGE_LIMIT), cursor: pageParam || undefined },
        signal,
      ),
    placeholderData: keepPreviousData,
    initialPageParam: "",
    getNextPageParam: (last: Page<Utensil>) => last.next_cursor ?? undefined,
  });

export const utensilOptionsQuery = (
  barId: string,
  kind?: UtensilKind,
): ApiQueryOptions<Utensil[], (string | undefined)[]> =>
  queryOptions({
    queryKey: [...utensilsKey(barId), "options", kind],
    staleTime: 60_000,
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      collectPages((query) => fetchUtensilPage(barId, { ...query, kind }, signal)),
  });

export const utensilQuery = (barId: string, id: string): ApiQueryOptions<Utensil, string[]> =>
  queryOptions({
    queryKey: [...utensilsKey(barId), "detail", id],
    queryFn: async () => unwrap(await bar.utensils[":id"].$get({ param: { barId, id } })),
  });

/** Create, update and delete; each refreshes the bar's utensil queries. */
export function useUtensilMutations(barId: string): {
  create: UseMutationResult<Utensil, Error, CreateUtensil>;
  update: UseMutationResult<Utensil, Error, { id: string; json: UpdateUtensil }>;
  remove: UseMutationResult<unknown, Error, string>;
} {
  const queryClient = useQueryClient();
  const onSuccess = (): Promise<void> =>
    queryClient.invalidateQueries({ queryKey: utensilsKey(barId) });
  return {
    create: useMutation({
      mutationFn: async (json: CreateUtensil) =>
        unwrap(await bar.utensils.$post({ param: { barId }, json })),
      onSuccess,
    }),
    update: useMutation({
      mutationFn: async ({ id, json }: { id: string; json: UpdateUtensil }) =>
        unwrap(await bar.utensils[":id"].$patch({ param: { barId, id }, json })),
      onSuccess,
    }),
    remove: useMutation({
      mutationFn: async (id: string) =>
        unwrap(await bar.utensils[":id"].$delete({ param: { barId, id } })),
      onSuccess,
    }),
  };
}
