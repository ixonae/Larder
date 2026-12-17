import {
  ancestors,
  type BarSummary,
  buildTree,
  CATEGORY_KIND_LABEL,
  CATEGORY_KINDS,
  type Category,
  type CategoryKind,
  type CategoryTreeNode,
  flattenTree,
  hasRole,
  searchKey,
} from "@larder/shared";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Pencil, Plus, Trash2 } from "lucide-react";
import { type ChangeEvent, type JSX, type ReactNode, useState } from "react";
import { categoryTreeQuery, useCategoryMutations } from "@/api/categories.ts";
import { BarGate } from "@/components/bar-gate.tsx";
import { ChoiceMenu } from "@/components/choice-menu.tsx";
import { NoMatches } from "@/components/clear-filters.tsx";
import { ConfirmDialog } from "@/components/confirm-dialog.tsx";
import { SearchInput } from "@/components/search-input.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/states.tsx";
import { Thumbnail } from "@/components/thumbnail.tsx";
import { toast } from "@/components/toaster.tsx";
import { Button } from "@/components/ui/button.tsx";
import { onClosed } from "@/lib/dialog.ts";
import { CategorySheet, type SheetTarget } from "./category-sheet.tsx";

const Title = (): JSX.Element => <h1 className="text-3xl max-sm:text-2xl">Categories</h1>;

const KIND_OPTIONS: { value: CategoryKind | undefined; label: string }[] = [
  { value: undefined, label: "All kinds" },
  ...CATEGORY_KINDS.map((value) => ({ value, label: CATEGORY_KIND_LABEL[value] })),
];

export function CategoriesPage(): JSX.Element {
  return (
    <BarGate title="Categories">
      {(bar: BarSummary): JSX.Element => (
        <section className="mx-auto flex max-w-5xl flex-col gap-4">
          <CategoriesView key={bar.id} barId={bar.id} canEdit={hasRole(bar.role, "editor")} />
        </section>
      )}
    </BarGate>
  );
}

interface RowActions {
  /** Viewers only read: the add, edit and delete buttons are hidden. */
  canEdit: boolean;
  isOpen: (id: string) => boolean;
  toggle: (id: string) => void;
  add: (parent: Category) => void;
  edit: (category: Category) => void;
  remove: (category: Category) => void;
}

/** Keep matching categories and the ancestors that show where they are in the tree. */
function matchingTree(
  nodes: CategoryTreeNode[],
  query: string,
  kind: CategoryKind | undefined,
  parentPath: string = "",
): CategoryTreeNode[] {
  return nodes.flatMap((node) => {
    const path = `${parentPath} ${searchKey(node.name)}`.trim();
    const children = matchingTree(node.children, query, kind, path);
    const matches = path.includes(query) && (kind === undefined || node.kind === kind);
    return matches || children.length > 0 ? [{ ...node, children }] : [];
  });
}

function CategoriesView({
  barId,
  canEdit,
}: Readonly<{ barId: string; canEdit: boolean }>): JSX.Element {
  const tree = useQuery(categoryTreeQuery(barId, true));
  const { remove } = useCategoryMutations(barId);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [collapsedMatches, setCollapsedMatches] = useState<ReadonlySet<string>>(new Set());
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<CategoryKind>();
  const [target, setTarget] = useState<SheetTarget | null>(null);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const query = searchKey(q.trim());
  const filtering = query !== "" || kind !== undefined;
  const categories: CategoryTreeNode[] = tree.data ?? [];
  const nodes = filtering ? matchingTree(categories, query, kind) : categories;
  const branchIds = flattenTree(nodes).flatMap(({ item }) => item.parent_id ?? []);
  const isOpen = (id: string): boolean =>
    filtering ? !collapsedMatches.has(id) : expanded.has(id);
  const setAll = (expand: boolean): void => {
    if (filtering) setCollapsedMatches(new Set(expand ? [] : branchIds));
    else setExpanded(new Set(expand ? branchIds : []));
  };

  const clearFilters = (): void => {
    setQ("");
    setKind(undefined);
    setCollapsedMatches(new Set());
  };
  /** Opens the branch of a new category, and clears the search and kind if they would hide it. */
  const reveal = (created: Category): void => {
    const items: Category[] = [...flattenTree(categories).map(({ item }) => item), created];
    const matching = flattenTree(matchingTree(buildTree(items), query, kind));
    if (!matching.some(({ item }) => item.id === created.id)) clearFilters();
    const branch = new Set(ancestors(items, created.id).map(({ id }) => id));
    setExpanded((prev) => new Set([...prev, ...branch]));
    setCollapsedMatches((prev) => new Set([...prev].filter((id) => !branch.has(id))));
  };

  const actions: RowActions = {
    canEdit,
    isOpen,
    toggle: (id: string) =>
      (filtering ? setCollapsedMatches : setExpanded)((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    add: (parent: Category) => {
      setExpanded((prev) => new Set(prev).add(parent.id));
      setCollapsedMatches((prev) => {
        const next = new Set(prev);
        next.delete(parent.id);
        return next;
      });
      setTarget({ editing: null, parentId: parent.id });
    },
    edit: (category: Category) => setTarget({ editing: category, parentId: null }),
    remove: setDeleting,
  };

  let content: ReactNode;
  if (tree.isPending) {
    content = <LoadingState label="Loading categories…" />;
  } else if (tree.isError) {
    content = (
      <ErrorState
        error={tree.error}
        onRetry={(): ReturnType<typeof tree.refetch> => tree.refetch()}
      />
    );
  } else if (tree.data.length === 0) {
    content = (
      <EmptyState title="No categories yet">Add one to start organising your bar.</EmptyState>
    );
  } else if (nodes.length === 0) {
    content = <NoMatches title="No categories match" onClear={clearFilters} />;
  } else {
    content = (
      <nav aria-label="Category tree">
        <TreeList nodes={nodes} depth={0} actions={actions} />
      </nav>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <Title />
        {canEdit && (
          <Button onClick={(): void => setTarget({ editing: null, parentId: null })}>
            <Plus aria-hidden />
            Add category
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <SearchInput
          className="lg:min-w-56 lg:flex-1"
          aria-label="Search categories"
          placeholder="Search categories"
          value={q}
          onChange={(event: ChangeEvent<HTMLInputElement>): void => {
            setQ(event.currentTarget.value);
            setCollapsedMatches(new Set());
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <ChoiceMenu
            label="Kind"
            options={KIND_OPTIONS}
            initial={undefined}
            value={kind}
            onChange={(value: CategoryKind | undefined): void => {
              setKind(value);
              setCollapsedMatches(new Set());
            }}
          />
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={branchIds.every(isOpen)}
              onClick={(): void => setAll(true)}
            >
              Expand all
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!branchIds.some(isOpen)}
              onClick={(): void => setAll(false)}
            >
              Collapse all
            </Button>
          </div>
        </div>
      </div>

      {content}

      <CategorySheet
        barId={barId}
        tree={categories}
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
    </>
  );
}

function TreeList({
  nodes,
  depth,
  actions,
}: Readonly<{
  nodes: CategoryTreeNode[];
  depth: number;
  actions: RowActions;
}>): JSX.Element {
  return (
    <ul
      className={
        depth === 0 ? "flex flex-col rounded-xl border bg-card p-1.5 shadow-xs" : "flex flex-col"
      }
    >
      {nodes.map((node) => (
        <TreeRow key={node.id} node={node} depth={depth} actions={actions} />
      ))}
    </ul>
  );
}

function TreeRow({
  node,
  depth,
  actions,
}: Readonly<{
  node: CategoryTreeNode;
  depth: number;
  actions: RowActions;
}>): JSX.Element {
  const { children, ...category } = node;
  const open = actions.isOpen(node.id);
  return (
    <li>
      <div
        className="flex items-center rounded-md hover:bg-accent/50 max-sm:[&>button]:size-8 sm:gap-1"
        // Bound indentation so the name stays readable beside the row actions.
        style={{ paddingLeft: `min(${Math.min(depth, 5)}rem, ${depth * 2.5}vw, 12%)` }}
      >
        {children.length > 0 ? (
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={open}
            aria-label={`${open ? "Collapse" : "Expand"} ${node.name}`}
            onClick={(): void => actions.toggle(node.id)}
          >
            {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          </Button>
        ) : (
          <span className="size-8 shrink-0 sm:size-9" />
        )}
        <Thumbnail imageId={node.image_id} artworkKey={node.image_artwork_key} className="size-7" />
        <div className="min-w-0 flex-1 max-sm:pl-1">
          <div className="wrap-anywhere">{node.name}</div>
          {node.always_available && (
            <div className="text-muted-foreground text-xs">Always available</div>
          )}
        </div>
        <span className="hidden text-muted-foreground text-xs sm:inline">
          {CATEGORY_KIND_LABEL[node.kind]}
          {node.default_abv !== null && ` · ${node.default_abv}%`}
        </span>
        {actions.canEdit && (
          <>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Add under ${node.name}`}
              onClick={(): void => actions.add(category)}
            >
              <Plus aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Edit ${node.name}`}
              onClick={(): void => actions.edit(category)}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${node.name}`}
              onClick={(): void => actions.remove(category)}
            >
              <Trash2 aria-hidden />
            </Button>
          </>
        )}
      </div>
      {open && children.length > 0 && (
        <TreeList nodes={children} depth={depth + 1} actions={actions} />
      )}
    </li>
  );
}
