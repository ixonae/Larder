import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import type { JSX } from "react";
import { ErrorState } from "@/components/states.tsx";
import { Button } from "@/components/ui/button.tsx";

/**
 * Sits under a paged list: "Load more", and any error from refreshing the list or loading its next
 * page. The rows already loaded stay on screen; only a failed first load replaces the list.
 */
export function ListFooter({ list }: Readonly<{ list: UseInfiniteQueryResult }>): JSX.Element {
  return (
    <>
      {list.isRefetchError && (
        <ErrorState
          error={list.error}
          onRetry={(): ReturnType<typeof list.refetch> => list.refetch()}
        />
      )}
      {list.isFetchNextPageError && (
        <p role="alert" className="text-destructive text-sm">
          {list.error.message}
        </p>
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          disabled={list.isFetchingNextPage || list.isPlaceholderData}
          onClick={(): ReturnType<typeof list.fetchNextPage> => list.fetchNextPage()}
        >
          {list.isFetchNextPageError ? "Retry loading more" : "Load more"}
        </Button>
      )}
    </>
  );
}
