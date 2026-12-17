import type { JSX } from "react";
import { EmptyState } from "@/components/states.tsx";
import { Button } from "@/components/ui/button.tsx";

/** Sits at the end of a row of filters while any of them is active; the search text is kept. */
export function ClearFilters({ onClear }: Readonly<{ onClear: () => unknown }>): JSX.Element {
  return (
    <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={onClear}>
      Clear filters
    </Button>
  );
}

/** Nothing matches the search and filters: says so, and offers to show everything again. */
export function NoMatches({
  title,
  onClear,
}: Readonly<{ title: string; onClear: () => unknown }>): JSX.Element {
  return (
    <EmptyState title={title}>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="text-foreground"
        onClick={onClear}
      >
        Clear search and filters
      </Button>
    </EmptyState>
  );
}
