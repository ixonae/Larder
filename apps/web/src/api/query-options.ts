import type { Page } from "@larder/shared";
import type {
  InfiniteData,
  QueryKey,
  QueryKeyWithDataTag,
  queryOptions,
  UndefinedInitialDataInfiniteOptions,
} from "@tanstack/react-query";

// Keep the data tags used by TanStack Query to infer cache reads and writes from a query key.
export type ApiQueryOptions<T, TKey extends QueryKey = QueryKey> = ReturnType<
  typeof queryOptions<T, Error, T, TKey>
>;

export type ApiInfiniteQueryOptions<
  T,
  TPageParam extends string | undefined,
  TKey extends QueryKey = QueryKey,
> = UndefinedInitialDataInfiniteOptions<
  Page<T>,
  Error,
  InfiniteData<Page<T>, TPageParam>,
  TKey,
  TPageParam
> &
  QueryKeyWithDataTag<TKey, InfiniteData<Page<T>, TPageParam>, Error>;
