import {
  type BarSummary,
  hasRole,
  nameKey,
  UTENSIL_KIND_PLURAL,
  UTENSIL_KINDS,
  UTENSIL_NAME_MAX,
  type Utensil,
  type UtensilKind,
} from "@larder/shared";
import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Pencil, Plus, Trash2, UtensilsCrossed } from "lucide-react";
import { type ChangeEvent, type JSX, type ReactNode, useState } from "react";
import { z } from "zod";
import { useUtensilMutations, utensilListQuery } from "@/api/utensils.ts";
import { BarGate } from "@/components/bar-gate.tsx";
import { ChipRadioGroup } from "@/components/chip-radio-group.tsx";
import { NoMatches } from "@/components/clear-filters.tsx";
import { ConfirmDialog } from "@/components/confirm-dialog.tsx";
import { ListFooter } from "@/components/list-footer.tsx";
import { SearchInput } from "@/components/search-input.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/states.tsx";
import { Thumbnail } from "@/components/thumbnail.tsx";
import { toast } from "@/components/toaster.tsx";
import { Button } from "@/components/ui/button.tsx";
import { useDebouncedSearch } from "@/lib/debounced-search.ts";
import { onClosed } from "@/lib/dialog.ts";
import { UtensilSheet, type UtensilTarget } from "./utensil-sheet.tsx";

const KIND_OPTIONS: { value: UtensilKind | undefined; label: string }[] = [
  { value: undefined, label: "All" },
  ...UTENSIL_KINDS.map((value) => ({ value, label: UTENSIL_KIND_PLURAL[value] })),
];

/** List filters live in the URL, so they survive a reload and going back. Bad values are dropped. */
export const utensilsSearchSchema = z.object({
  q: z.string().max(UTENSIL_NAME_MAX).optional().catch(undefined),
  kind: z.enum(UTENSIL_KINDS).optional().catch(undefined),
});
type UtensilsSearch = z.infer<typeof utensilsSearchSchema>;

const route = getRouteApi("/utensils");

export function UtensilsPage(): JSX.Element {
  return (
    <BarGate title="Utensils">
      {(bar: BarSummary): JSX.Element => <UtensilsView key={bar.id} bar={bar} />}
    </BarGate>
  );
}

function UtensilsView({ bar }: Readonly<{ bar: BarSummary }>): JSX.Element {
  const canEdit = hasRole(bar.role, "editor");
  const search: UtensilsSearch = route.useSearch();
  const navigate = route.useNavigate();
  const setSearch = (patch: UtensilsSearch): Promise<void> =>
    navigate({ to: "/utensils", search: { ...search, ...patch }, replace: true });
  const [q, setQ] = useDebouncedSearch(search.q ?? "", (value) =>
    setSearch({ q: value || undefined }),
  );
  const query = search.q?.trim() || undefined;
  const list = useInfiniteQuery(utensilListQuery(bar.id, { q: query, kind: search.kind }));
  const clearAll = (): Promise<void> => {
    setQ("");
    return navigate({ to: "/utensils", search: {}, replace: true });
  };
  /** Clears the search and kind if they would hide a new utensil; matches like the API. */
  const reveal = (created: Utensil): void => {
    const shown =
      nameKey(created.name).includes(nameKey(query ?? "")) &&
      (search.kind === undefined || search.kind === created.kind);
    if (!shown) void clearAll();
  };
  const { remove } = useUtensilMutations(bar.id);
  const [target, setTarget] = useState<UtensilTarget>(null);
  const [deleting, setDeleting] = useState<Utensil | null>(null);
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  let content: ReactNode;
  // Earlier results stay on screen while new filters load; an empty list has nothing to keep.
  if (list.isPending || (list.isPlaceholderData && items.length === 0)) {
    content = <LoadingState label="Loading utensils…" />;
  } else if (list.isLoadingError) {
    content = (
      <ErrorState
        error={list.error}
        onRetry={(): ReturnType<typeof list.refetch> => list.refetch()}
      />
    );
  } else if (items.length === 0) {
    content =
      query || search.kind ? (
        <NoMatches title="No utensils match" onClear={clearAll} />
      ) : (
        <EmptyState title="No utensils yet">Add your glasses and bar tools.</EmptyState>
      );
  } else {
    content = UTENSIL_KINDS.map((kind) => {
      const group = items.filter((u) => u.kind === kind);
      if (group.length === 0) return null;
      const heading = `utensils-${kind}`;
      return (
        <div key={kind} className="flex flex-col gap-2">
          <h2 id={heading} className="font-medium text-muted-foreground text-sm">
            {UTENSIL_KIND_PLURAL[kind]}
          </h2>
          <ul
            aria-labelledby={heading}
            className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card shadow-xs"
          >
            {group.map((utensil) => (
              <li key={utensil.id} className="flex items-center gap-2 p-3">
                <Thumbnail
                  imageId={utensil.image_id}
                  artworkKey={utensil.image_artwork_key}
                  icon={UtensilsCrossed}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{utensil.name}</p>
                  {(utensil.capacity_ml !== null || utensil.description) && (
                    <p className="truncate text-muted-foreground text-sm">
                      {[
                        utensil.capacity_ml !== null && `${utensil.capacity_ml} ml`,
                        utensil.description,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>
                {canEdit && (
                  <>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${utensil.name}`}
                      onClick={(): void => setTarget(utensil)}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${utensil.name}`}
                      onClick={(): void => setDeleting(utensil)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      );
    });
  }

  return (
    <section className="mx-auto flex max-w-5xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-3xl">Utensils</h1>
        {canEdit && (
          <Button onClick={(): void => setTarget("new")}>
            <Plus aria-hidden />
            Add utensil
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <SearchInput
          className="lg:min-w-56 lg:flex-1"
          aria-label="Search utensils"
          placeholder="Search utensils"
          maxLength={UTENSIL_NAME_MAX}
          value={q}
          onChange={(event: ChangeEvent<HTMLInputElement>): void => setQ(event.currentTarget.value)}
        />
        <ChipRadioGroup
          label="Utensil kind"
          options={KIND_OPTIONS}
          value={search.kind}
          onChange={(kind: UtensilKind | undefined): Promise<void> => setSearch({ kind })}
        />
      </div>

      {content}
      <ListFooter list={list} />

      <UtensilSheet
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
