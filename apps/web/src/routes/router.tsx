import {
  alcoholFilterSchema,
  COCKTAIL_METHODS,
  COCKTAIL_SORTS,
  idSchema,
  MAX_FILTER_VALUES,
} from "@larder/shared";
import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  type RouterHistory,
  redirect,
} from "@tanstack/react-router";
import { z } from "zod";
import { AppShell } from "@/components/app-shell.tsx";
import { NotFoundPage } from "@/components/section-page.tsx";
import { SignUpPage } from "@/features/account/sign-up.tsx";
import { BottleDetailPage, bottleSearchSchema } from "@/features/bottles/bottle-detail-page.tsx";
import { BottlesPage, bottlesSearchSchema } from "@/features/bottles/bottles-page.tsx";
import { CategoriesPage } from "@/features/categories/categories-page.tsx";
import { CocktailDetailPage } from "@/features/cocktails/cocktail-detail-page.tsx";
import { CocktailsPage } from "@/features/cocktails/cocktails-page.tsx";
import { PantryPage, pantrySearchSchema } from "@/features/pantry/pantry-page.tsx";
import { TastingsPage, tastingsSearchSchema } from "@/features/tastings/tastings-page.tsx";
import { UtensilsPage, utensilsSearchSchema } from "@/features/utensils/utensils-page.tsx";
import { trueOnlyFlag } from "@/lib/search-params.ts";

const loadCocktailEditor = (): Promise<
  typeof import("@/features/cocktails/cocktail-editor-page.tsx")
> => import("@/features/cocktails/cocktail-editor-page.tsx");

declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    /** Also shown to signed-out visitors, instead of the sign-in form. */
    public?: boolean;
  }
}

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: () => {
    throw redirect({ to: "/cocktails" });
  },
});

/**
 * A filter that takes several values; anything malformed in the URL is dropped. A lone value
 * (an older `?tag=<id>` bookmark) counts as a list of one.
 */
const listOf = <T extends z.ZodType>(
  item: T,
): z.ZodCatch<z.ZodOptional<z.ZodPreprocess<z.ZodArray<T>, unknown>>> =>
  z
    .preprocess(
      (value) => (typeof value === "string" ? [value] : value),
      z.array(item).min(1).max(MAX_FILTER_VALUES),
    )
    .optional()
    .catch(undefined);
const cocktailsSearchSchema = z.object({
  q: z.string().max(100).optional().catch(undefined),
  alcohol: listOf(alcoholFilterSchema),
  mixer: listOf(idSchema),
  method: listOf(z.enum(COCKTAIL_METHODS)),
  tag: listOf(idSchema),
  missing: z.number().int().nonnegative().optional().catch(undefined),
  sort: z.enum(COCKTAIL_SORTS).optional().catch(undefined),
  favourite: trueOnlyFlag,
});

export const routeTree = rootRoute.addChildren([
  indexRoute,
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/signup",
    component: SignUpPage,
    staticData: { public: true },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings",
    component: lazyRouteComponent(
      () => import("@/features/account/settings-page.tsx"),
      "SettingsPage",
    ),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/admin",
    component: lazyRouteComponent(() => import("@/features/admin/admin-page.tsx"), "AdminPage"),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/bars",
    component: lazyRouteComponent(() => import("@/features/bars/bars-page.tsx"), "BarsPage"),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/invite",
    component: lazyRouteComponent(() => import("@/features/bars/invite-page.tsx"), "InvitePage"),
    staticData: { public: true },
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/cocktails",
    validateSearch: cocktailsSearchSchema,
    component: CocktailsPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/cocktails/$cocktailId",
    validateSearch: cocktailsSearchSchema,
    component: CocktailDetailPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/cocktails/new",
    validateSearch: cocktailsSearchSchema.extend({
      variantOf: idSchema.optional().catch(undefined),
    }),
    component: lazyRouteComponent(loadCocktailEditor, "NewCocktailPage"),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/cocktails/$cocktailId/edit",
    validateSearch: cocktailsSearchSchema,
    component: lazyRouteComponent(loadCocktailEditor, "EditCocktailPage"),
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/bottles",
    validateSearch: bottlesSearchSchema,
    component: BottlesPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/bottles/$productId",
    validateSearch: bottleSearchSchema,
    component: BottleDetailPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/tastings",
    validateSearch: tastingsSearchSchema,
    component: TastingsPage,
  }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/pantry",
    validateSearch: pantrySearchSchema,
    component: PantryPage,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/categories", component: CategoriesPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/utensils",
    validateSearch: utensilsSearchSchema,
    component: UtensilsPage,
  }),
]);

export function createAppRouter(
  context: RouterContext,
  history?: RouterHistory,
): ReturnType<typeof createRouter<typeof routeTree>> {
  return createRouter({ routeTree, context, ...(history && { history }) });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
