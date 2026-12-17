import { type Category, imageUrl, type PantryIngredient } from "@larder/shared";
import { screen, waitFor, within } from "@testing-library/react";
import { delay, HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { failure, fixtureId, page, timestamps } from "@/test/fixtures.ts";
import { BAR_ID, meFixture, server } from "@/test/msw.ts";
import { choose, renderWithProviders } from "@/test/render.tsx";

const url = `/api/bars/${BAR_ID}/pantry-ingredients`;
const treeUrl = `/api/bars/${BAR_ID}/categories/tree`;
let seq = 200;
const nextId = (): string => fixtureId(++seq);

const category = (name: string): Category => ({
  id: nextId(),
  name,
  parent_id: null,
  kind: name === "Garnish" ? "garnish" : "other",
  default_abv: null,
  always_available: false,
  description: null,
  image_id: null,
  ...timestamps,
});
const garnish = category("Garnish");
const pantry = category("Pantry");

const ingredient = (
  name: string,
  group: Category,
  extra: Partial<PantryIngredient> = {},
): PantryIngredient => ({
  id: nextId(),
  name,
  category_id: group.id,
  category_name: group.name,
  image_id: null,
  in_stock: false,
  always_available: false,
  ...timestamps,
  ...extra,
});

let store: PantryIngredient[] = [];
let requests: { method: string; body?: unknown }[] = [];
const byName = (name: string): PantryIngredient =>
  store.find((i) => i.name === name) as PantryIngredient;
const groupOf = (id: string): Category => [garnish, pantry].find((c) => c.id === id) as Category;

/** A small fake of the pantry API: pages of `pageSize`, and a duplicate-name check. */
function useFakeApi(pageSize = 200, tree = [garnish, pantry]): void {
  server.use(
    http.get(treeUrl, () =>
      HttpResponse.json({ items: tree.map((c) => ({ ...c, children: [] })) }),
    ),
    http.get(`${url}/category-ids`, () =>
      HttpResponse.json({ items: [...new Set(store.map((item) => item.category_id))] }),
    ),
    http.get(url, ({ request }) => {
      const query = new URL(request.url).searchParams;
      const start = Number(query.get("cursor") ?? 0);
      const q = query.get("q")?.toLowerCase() ?? "";
      const categoryId = query.get("category_id");
      const available = query.get("available");
      const sorted = store
        .filter(
          (i) =>
            i.name.toLowerCase().includes(q) &&
            (categoryId === null || i.category_id === categoryId) &&
            (available === null || String(i.in_stock || i.always_available) === available),
        )
        .sort((a, b) => a.name.localeCompare(b.name));
      const next = start + pageSize < sorted.length ? String(start + pageSize) : null;
      return HttpResponse.json({ items: sorted.slice(start, start + pageSize), next_cursor: next });
    }),
    http.post(url, async ({ request }) => {
      const body = (await request.json()) as Partial<PantryIngredient> & {
        name: string;
        category_id: string;
      };
      requests.push({ method: "POST", body });
      if (store.some((i) => i.name === body.name && i.category_id === body.category_id)) {
        const message = `An ingredient named "${body.name}" already exists in this category`;
        return failure("CONFLICT", 409, message, [{ path: ["name"], message }]);
      }
      const created = ingredient(body.name, groupOf(body.category_id), body);
      store.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${url}/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Partial<PantryIngredient>;
      requests.push({ method: "PATCH", body });
      store = store.map((i) =>
        i.id === params.id
          ? {
              ...i,
              ...body,
              category_name: groupOf(body.category_id ?? i.category_id).name,
            }
          : i,
      );
      return HttpResponse.json(store.find((i) => i.id === params.id));
    }),
    http.delete(`${url}/:id`, ({ params }) => {
      requests.push({ method: "DELETE" });
      store = store.filter((i) => i.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

beforeEach(() => {
  store = [
    ingredient("Lemon", garnish),
    ingredient("Mint", garnish, { in_stock: true }),
    ingredient("Ice", pantry, { always_available: true }),
    ingredient("Egg", pantry),
  ];
  requests = [];
  useFakeApi();
});

const rows = (name: string): string[] =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((li) => li.textContent);
const stockButton = (name: string): HTMLElement =>
  screen.getByRole("button", { name: `${name} in stock` });

async function open(path = "/pantry"): Promise<ReturnType<typeof renderWithProviders>> {
  const view = renderWithProviders(path);
  await screen.findByRole("list", { name: "Garnish" });
  return view;
}

describe("PantryPage", () => {
  it("groups ingredients by category, showing stock and staples distinctly", async () => {
    await open();
    expect(rows("Garnish")).toEqual(["LemonOut of stock", "MintIn stock"]);
    expect(rows("Pantry")).toEqual(["EggOut of stock", "IceAlways available"]);
    expect(stockButton("Mint")).toHaveAttribute("aria-pressed", "true");
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: "Ice in stock" })).not.toBeInTheDocument();
  });

  it("combines pantry search, category and availability, and refreshes after restocking", async () => {
    const { user, router } = await open();
    const search = screen.getByRole("searchbox", { name: "Search pantry" });
    await user.type(search, "lemon");
    await waitFor(() => expect(screen.queryByText("Mint")).not.toBeInTheDocument());
    expect(await screen.findByText("Lemon")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.click(screen.getByRole("option", { name: "Pantry" }));
    expect(await screen.findByText("No ingredients match")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.click(screen.getByRole("option", { name: "Garnish" }));
    expect(await screen.findByText("Lemon")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Availability" }));
    await user.click(screen.getByRole("radio", { name: "Out of stock" }));
    expect(await screen.findByText("Lemon")).toBeVisible();
    await user.click(stockButton("Lemon"));
    expect(await screen.findByText("No ingredients match")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Availability" }));
    await user.click(screen.getByRole("radio", { name: "Available" }));
    expect(await screen.findByText("Lemon")).toBeVisible();
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(search).toHaveValue("lemon");
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "lemon" }));
    await user.clear(search);
    expect(await screen.findByText("Mint")).toBeVisible();
    expect(router.state.location.search).toEqual({});
  });

  it("restores filters from the URL, and clears them with the search when nothing matches", async () => {
    const { user, router } = renderWithProviders(
      `/pantry?q=mint&category=${pantry.id}&available=true`,
    );
    const empty = await screen.findByText("No ingredients match");
    expect(empty).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Search pantry" });
    expect(search).toHaveValue("mint");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent(
      "Category: Pantry",
    );
    expect(screen.getByRole("button", { name: "Availability" })).toHaveTextContent(
      "Availability: Available",
    );
    await user.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByText("Lemon")).toBeVisible();
    expect(search).toHaveValue("");
    expect(router.state.location.search).toEqual({});
  });

  it("drops malformed filters, and can clear a category that no longer exists", async () => {
    const { user, router } = renderWithProviders(`/pantry?category=${nextId()}&available=maybe`);
    expect(await screen.findByText("No ingredients match")).toBeVisible();
    const picker = screen.getByRole("combobox", { name: "Category" });
    expect(picker).toHaveTextContent("Category: Unavailable");
    expect(screen.getByRole("button", { name: "Availability" })).toHaveTextContent(
      /^Availability$/,
    );
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "All categories" }));
    expect(await screen.findByText("Lemon")).toBeVisible();
    expect(router.state.location.search).toEqual({});
  });

  it("keeps the previous ingredients on screen while a filter loads", async () => {
    const reply = Promise.withResolvers<void>();
    server.use(
      http.get(url, async ({ request }) => {
        if (new URL(request.url).searchParams.get("available") === "true") await reply.promise;
      }),
    );
    const { user, router } = await open();
    await user.click(screen.getByRole("button", { name: "Availability" }));
    await user.click(screen.getByRole("radio", { name: "Available" }));
    await waitFor(() => expect(router.state.location.search).toEqual({ available: true }));
    expect(screen.getByText("Lemon")).toBeVisible();
    expect(screen.queryByText("Loading the pantry…")).not.toBeInTheDocument();
    reply.resolve();
    await waitFor(() => expect(screen.queryByText("Lemon")).not.toBeInTheDocument());
    expect(screen.getByText("Mint")).toBeVisible();
  });

  it("refreshes an availability filter opened while a stock update is saving", async () => {
    const finishPatch = Promise.withResolvers<void>();
    const filterStarted = Promise.withResolvers<void>();
    const staleReadAborted = Promise.withResolvers<void>();
    let firstRead = true;
    server.use(
      http.patch(`${url}/:id`, async () => {
        await finishPatch.promise;
        const lemon = byName("Lemon");
        lemon.in_stock = true;
        return HttpResponse.json(lemon);
      }),
      http.get(url, async ({ request }) => {
        if (new URL(request.url).searchParams.get("available") !== "true") return;
        if (!firstRead) return page([byName("Lemon")]);
        firstRead = false;
        request.signal.addEventListener("abort", () => staleReadAborted.resolve(), { once: true });
        filterStarted.resolve();
        await staleReadAborted.promise;
        return page([]);
      }),
    );
    const { user } = await open();
    await user.click(stockButton("Lemon"));
    await user.click(screen.getByRole("button", { name: "Availability" }));
    await user.click(screen.getByRole("radio", { name: "Available" }));
    await filterStarted.promise;
    finishPatch.resolve();
    await waitFor(() => expect(screen.queryByText("Mint")).not.toBeInTheDocument());
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true");
  });

  it.each(["new", "cached"])(
    "refreshes a %s category filter opened while a stock update is saving",
    async (state) => {
      // A previously visited category has a cached page that predates the addition of Mint.
      if (state === "cached") store = store.filter((item) => item.name !== "Mint");
      const { user } = await open(
        state === "cached" ? `/pantry?category=${garnish.id}` : "/pantry",
      );
      if (state === "cached") {
        store.push(ingredient("Mint", garnish, { in_stock: true }));
        await user.click(screen.getByRole("button", { name: "Clear filters" }));
        await screen.findByText("Mint");
      }
      const finishPatch = Promise.withResolvers<void>();
      const filterStarted = Promise.withResolvers<void>();
      const staleReadAborted = Promise.withResolvers<void>();
      let firstRead = true;
      server.use(
        http.patch(`${url}/:id`, async () => {
          await finishPatch.promise;
          store = store.map((i) => (i.name === "Lemon" ? { ...i, in_stock: true } : i));
          return HttpResponse.json(byName("Lemon"));
        }),
        http.get(url, async ({ request }) => {
          if (new URL(request.url).searchParams.get("category_id") !== garnish.id || !firstRead)
            return;
          firstRead = false;
          const stale = page([byName("Lemon")]);
          request.signal.addEventListener("abort", () => staleReadAborted.resolve(), {
            once: true,
          });
          filterStarted.resolve();
          await staleReadAborted.promise;
          return stale;
        }),
      );
      await user.click(stockButton("Lemon"));
      await user.click(screen.getByRole("combobox", { name: "Category" }));
      await user.click(screen.getByRole("option", { name: "Garnish" }));
      await filterStarted.promise;
      finishPatch.resolve();
      await staleReadAborted.promise;
      await waitFor(() => expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true"));
      expect(await screen.findByText("Mint")).toBeVisible();
    },
  );

  it("filters by a category whose kind no longer takes new ingredients", async () => {
    const juice: Category = { ...category("Juice"), kind: "juice" };
    const unused: Category = { ...category("Gin"), kind: "spirit" };
    store.push(ingredient("Lime juice", juice));
    useFakeApi(200, [garnish, pantry, juice, unused]);
    const { user } = await open();
    const picker = screen.getByRole("combobox", { name: "Category" });
    await user.click(picker);
    expect(screen.queryByRole("option", { name: "Gin" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "Juice" }));
    await waitFor(() => expect(screen.queryByText("Lemon")).not.toBeInTheDocument());
    expect(screen.getByText("Lime juice")).toBeVisible();
    expect(picker).toHaveTextContent("Category: Juice");
  });

  it("keeps a reclassified category selectable across pages and other category filters", async () => {
    const juice: Category = { ...category("Juice"), kind: "juice" };
    store.push(ingredient("Yuzu juice", juice));
    useFakeApi(3, [garnish, pantry, juice]);
    const { user } = await open();
    expect(screen.queryByText("Yuzu juice")).not.toBeInTheDocument();
    const picker = screen.getByRole("combobox", { name: "Category" });
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Juice" })).toBeVisible();
    await user.click(screen.getByRole("option", { name: "Pantry" }));
    await waitFor(() => expect(screen.queryByText("Lemon")).not.toBeInTheDocument());
    await user.click(picker);
    await user.click(screen.getByRole("option", { name: "Juice" }));
    expect(await screen.findByText("Yuzu juice")).toBeVisible();
  });

  it.each([treeUrl, `${url}/category-ids`])(
    "retries loading category options after %s fails",
    async (endpoint) => {
      const juice: Category = { ...category("Juice"), kind: "juice" };
      store.push(ingredient("Lime juice", juice));
      useFakeApi(200, [garnish, pantry, juice]);
      server.use(http.get(endpoint, () => failure("INTERNAL", 500, "Boom"), { once: true }));
      const { user } = await open();
      expect(await screen.findByText("Boom")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(screen.queryByText("Boom")).not.toBeInTheDocument());
      await user.click(screen.getByRole("combobox", { name: "Category" }));
      expect(screen.getByRole("option", { name: "Garnish" })).toBeInTheDocument();
      expect(await screen.findByRole("option", { name: "Juice" })).toBeVisible();
    },
  );

  it("shows the saved picture by default and lets editors remove it", async () => {
    const lemon = byName("Lemon");
    const imageId = nextId();
    lemon.image_id = imageId;
    server.use(
      http.delete(`${url}/${lemon.id}/image`, () => {
        byName("Lemon").image_id = null;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = await open();
    const garnishList = screen.getByRole("list", { name: "Garnish" });
    const thumbnail = garnishList.querySelector("img");
    expect(thumbnail).toHaveAttribute("src", imageUrl(imageId, "small"));
    expect(thumbnail).toHaveAttribute("loading", "lazy");

    await user.click(screen.getByRole("button", { name: "Edit Lemon" }));
    expect(await screen.findByRole("img", { name: "Preview" })).toHaveAttribute(
      "src",
      imageUrl(imageId, "thumb"),
    );
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(garnishList.querySelector("img")).toBeNull());
  });

  it("heads each group with its category path, keeping same-named sub-categories apart", async () => {
    const juice = category("Juice");
    const citrus = (parent: Category): Category => ({
      ...category("Citrus"),
      parent_id: parent.id,
    });
    const garnishCitrus = citrus(garnish);
    const juiceCitrus = citrus(juice);
    store = [ingredient("Yuzu", garnishCitrus), ingredient("Yuzu juice", juiceCitrus)];
    server.use(
      http.get(treeUrl, () =>
        HttpResponse.json({
          items: [
            { ...garnish, children: [{ ...garnishCitrus, children: [] }] },
            { ...juice, children: [{ ...juiceCitrus, children: [] }] },
          ],
        }),
      ),
    );
    renderWithProviders("/pantry");
    expect(await screen.findByRole("list", { name: "Garnish › Citrus" })).toHaveTextContent("Yuzu");
    expect(rows("Juice › Citrus")).toEqual(["Yuzu juiceOut of stock"]);
  });

  it("keeps a stock tap that lands after the list left the cache", async () => {
    server.use(
      http.patch(`${url}/:id`, async () => {
        await delay(30);
        return HttpResponse.json({ ...byName("Lemon"), in_stock: true });
      }),
    );
    const { user, queryClient } = await open();
    await user.click(stockButton("Lemon"));
    queryClient.removeQueries({ queryKey: ["bars", BAR_ID, "pantry"] });
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(screen.queryByText("Could not update Lemon")).not.toBeInTheDocument();
  });

  it("restocks a lemon in one tap, and keeps it after revisiting the screen", async () => {
    const { user } = await open();
    await user.click(stockButton("Lemon"));
    await waitFor(() => expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true"));
    expect(requests).toEqual([{ method: "PATCH", body: { in_stock: true } }]);

    const nav = screen.getByRole("navigation", { name: "Bottom navigation" });
    await user.click(within(nav).getByRole("link", { name: "Bottles" }));
    await screen.findByRole("heading", { name: "Bottles" });
    await user.click(within(nav).getByRole("link", { name: "Pantry" }));
    await screen.findByRole("list", { name: "Garnish" });
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true");
    expect(byName("Lemon").in_stock).toBe(true);
  });

  it("recovers after a failed update", async () => {
    let fail = true;
    server.use(
      http.patch(`${url}/:id`, async () => {
        if (!fail) return;
        await delay(10);
        return failure("INTERNAL", 500, "Down");
      }),
    );
    const { user } = await open();
    await user.click(stockButton("Lemon"));
    expect(await screen.findByText("Could not update Lemon")).toBeInTheDocument();
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "false");
    expect(stockButton("Lemon")).toBeEnabled();

    fail = false;
    await user.click(stockButton("Lemon"));
    await waitFor(() => expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true"));
    expect(byName("Lemon").in_stock).toBe(true);
  });

  it("loads more pages", async () => {
    useFakeApi(3);
    const { user } = renderWithProviders("/pantry");
    await screen.findByRole("list", { name: "Garnish" });
    expect(screen.queryByText("Mint")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Mint")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("keeps the ingredients on screen when refreshing a filtered list fails", async () => {
    const { user } = await open("/pantry?available=false");
    let fail = true;
    server.use(
      http.get(url, () => {
        if (fail) return failure("INTERNAL", 500, "Down");
      }),
    );
    await user.click(stockButton("Lemon"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    expect(screen.getByText("Egg")).toBeVisible();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Lemon")).not.toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Egg")).toBeVisible();
  });

  it("keeps the loaded pages when the next one fails, and retries it", async () => {
    useFakeApi(3);
    const { user } = await open();
    server.use(http.get(url, () => failure("INTERNAL", 500, "Down"), { once: true }));
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    expect(screen.getByText("Lemon")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry loading more" }));
    expect(await screen.findByText("Mint")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("still loads the next page when a stock update interrupts it", async () => {
    useFakeApi(3);
    const { user } = await open();
    const nextPageStarted = Promise.withResolvers<void>();
    server.use(
      http.get(
        url,
        async ({ request }) => {
          nextPageStarted.resolve();
          await new Promise((resolve) => request.signal.addEventListener("abort", resolve));
          return page([]);
        },
        { once: true },
      ),
    );
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await nextPageStarted.promise;
    await user.click(stockButton("Lemon"));
    expect(await screen.findByText("Mint")).toBeVisible();
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true");
  });

  it("does not load the next page when the refresh after a stock update fails", async () => {
    useFakeApi(3);
    const { user } = await open();
    const nextPageStarted = Promise.withResolvers<void>();
    const cursors: (string | null)[] = [];
    server.use(
      http.get(url, async ({ request }) => {
        cursors.push(new URL(request.url).searchParams.get("cursor"));
        if (cursors.length > 1) return failure("INTERNAL", 500, "Down");
        nextPageStarted.resolve();
        await new Promise((resolve) => request.signal.addEventListener("abort", resolve));
        return page([]);
      }),
    );
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await nextPageStarted.promise;
    await user.click(stockButton("Lemon"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    await waitFor(() => expect(stockButton("Lemon")).toBeEnabled());
    expect(stockButton("Lemon")).toHaveAttribute("aria-pressed", "true");
    expect(cursors).toEqual(["3", null]);
  });

  it("shows an empty state, and a load error with a retry", async () => {
    let fail = true;
    server.use(http.get(url, () => (fail ? failure("INTERNAL", 500, "Down") : page([]))));
    const { user } = renderWithProviders("/pantry");
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The pantry is empty")).toBeInTheDocument();
  });

  it("shows viewers the stock without edit actions", async () => {
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ ...meFixture, bars: [{ ...meFixture.bars[0], role: "viewer" }] }),
      ),
    );
    await open();
    expect(rows("Garnish")).toEqual(["LemonOut of stock", "MintIn stock"]);
    expect(screen.queryByRole("button", { name: "Lemon in stock" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add ingredient" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Lemon" })).not.toBeInTheDocument();
  });

  it("deletes an ingredient after confirmation", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Delete Egg" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Egg?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Deleted Egg")).toBeInTheDocument();
    await waitFor(() => expect(rows("Pantry")).toEqual(["IceAlways available"]));
    await user.click(screen.getByRole("button", { name: "Delete Ice" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(store).toHaveLength(3);
  });
});

describe("IngredientSheet", () => {
  it("adds an ingredient under Pantry by default and offers only relevant categories", async () => {
    useFakeApi(200, [
      garnish,
      pantry,
      { ...category("Syrup"), kind: "syrup" },
      { ...category("Gin"), kind: "spirit" },
      { ...category("Juice"), kind: "juice" },
    ]);
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    const picker = await within(sheet).findByRole("combobox", { name: "Category" });
    expect(picker).toHaveTextContent("Pantry");
    await user.click(picker);
    expect(await screen.findByRole("option", { name: "Syrup" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Gin" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Juice" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.type(within(sheet).getByLabelText("Name"), "Honey");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Ingredient added")).toBeInTheDocument();
    expect(requests[0]?.body).toEqual({
      name: "Honey",
      category_id: pantry.id,
      in_stock: true,
      always_available: false,
    });
    await waitFor(() => expect(rows("Pantry")).toContain("HoneyIn stock"));
  });

  // Honey is added in stock, under Pantry.
  it.each([
    ["q=hon", true],
    [`category=${pantry.id}&available=true`, true],
    ["q=lemon", false],
    [`category=${garnish.id}`, false],
    ["available=false", false],
  ])("with ?%s, keeps the filters after adding an ingredient: %s", async (filters, kept) => {
    const { user, router } = renderWithProviders(`/pantry?${filters}`);
    const search = await screen.findByRole("searchbox", { name: "Search pantry" });
    const before = router.state.location.search;
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    await user.type(await within(sheet).findByLabelText("Name"), "Honey");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Honey")).toBeVisible();
    expect(router.state.location.search).toEqual(kept ? before : {});
    if (!kept) expect(search).toHaveValue("");
  });

  it("keeps the out of stock filter after adding an ingredient that is out of stock", async () => {
    const { user, router } = await open("/pantry?available=false");
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    await user.type(await within(sheet).findByLabelText("Name"), "Honey");
    await user.click(within(sheet).getByRole("checkbox", { name: /in stock/i }));
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Honey")).toBeVisible();
    expect(router.state.location.search).toEqual({ available: false });
  });

  it("asks for a category when the bar has no Pantry grouping", async () => {
    useFakeApi(200, [garnish]);
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    await user.type(await within(sheet).findByLabelText("Name"), "Yuzu");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await within(sheet).findByText("Choose a category")).toBeInTheDocument();
    await choose(user, "Category", "Garnish");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Ingredient added")).toBeInTheDocument();
    expect(requests[0]?.body).toMatchObject({ name: "Yuzu", category_id: garnish.id });
  });

  it("sets and clears the staple setting", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Edit Egg" }));
    let sheet = await screen.findByRole("dialog", { name: "Edit Egg" });
    await user.click(await within(sheet).findByLabelText(/Always available/));
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Ingredient saved")).toBeInTheDocument();
    expect(requests[0]?.body).toEqual({
      name: "Egg",
      category_id: pantry.id,
      in_stock: false,
      always_available: true,
    });
    await waitFor(() =>
      expect(rows("Pantry")).toEqual(["EggAlways available", "IceAlways available"]),
    );

    await user.click(screen.getByRole("button", { name: "Edit Ice" }));
    sheet = await screen.findByRole("dialog", { name: "Edit Ice" });
    const staple = await within(sheet).findByLabelText(/Always available/);
    expect(staple).toBeChecked();
    await user.click(staple);
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(rows("Pantry")).toContain("IceOut of stock"));
    expect(byName("Ice").always_available).toBe(false);
  });

  it("shows a duplicate name on the field and other errors in a toast", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    await user.type(await within(sheet).findByLabelText("Name"), "Egg");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(
      await within(sheet).findByText('An ingredient named "Egg" already exists in this category'),
    ).toBeInTheDocument();

    server.use(http.post(url, () => failure("INTERNAL", 500, "Disk full")));
    await user.clear(within(sheet).getByLabelText("Name"));
    await user.type(within(sheet).getByLabelText("Name"), "Salt");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Could not save the ingredient")).toBeInTheDocument();
    expect(store).toHaveLength(4);
  });

  it("waits for the categories, and offers a retry when they fail to load", async () => {
    let fail = true;
    const { promise: loading, resolve: finishLoading } = Promise.withResolvers<void>();
    server.use(
      http.get(treeUrl, async () => {
        await loading;
        return fail
          ? failure("INTERNAL", 500, "No tree")
          : HttpResponse.json({ items: [{ ...pantry, children: [] }] });
      }),
    );
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    const sheet = await screen.findByRole("dialog", { name: "New ingredient" });
    try {
      expect(within(sheet).getByText("Loading categories…")).toBeInTheDocument();
    } finally {
      finishLoading();
    }
    expect(await within(sheet).findByText("No tree")).toBeInTheDocument();
    fail = false;
    await user.click(within(sheet).getByRole("button", { name: "Try again" }));
    expect(await within(sheet).findByLabelText("Category")).toHaveTextContent("Pantry");
  });

  it("closes without saving", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add ingredient" }));
    await screen.findByRole("dialog", { name: "New ingredient" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests).toEqual([]);
  });
});
