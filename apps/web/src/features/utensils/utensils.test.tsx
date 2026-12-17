import type { Utensil } from "@larder/shared";
import { screen, waitFor, within } from "@testing-library/react";
import { HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
import { failure, fixtureId, page, timestamps } from "@/test/fixtures.ts";
import { BAR_ID, meFixture, server } from "@/test/msw.ts";
import { choose, renderWithProviders } from "@/test/render.tsx";

const url = `/api/bars/${BAR_ID}/utensils`;
let seq = 100;
const utensil = (name: string, extra: Partial<Utensil> = {}): Utensil => ({
  id: fixtureId(++seq),
  name,
  kind: "glass",
  capacity_ml: null,
  description: null,
  image_id: null,
  ...timestamps,
  ...extra,
});

let store: Utensil[] = [];
let requests: { method: string; body?: unknown }[] = [];
const byName = (name: string): Utensil => store.find((u) => u.name === name) as Utensil;

/** A small fake of the utensils API: pages of `pageSize`, and a duplicate-name check. */
function useFakeApi(pageSize = 200): void {
  server.use(
    http.get(url, ({ request }) => {
      const query = new URL(request.url).searchParams;
      const start = Number(query.get("cursor") ?? 0);
      const q = query.get("q")?.toLowerCase() ?? "";
      const kind = query.get("kind");
      const sorted = store
        .filter((u) => u.name.toLowerCase().includes(q) && (kind === null || u.kind === kind))
        .sort((a, b) => a.name.localeCompare(b.name));
      const next = start + pageSize < sorted.length ? String(start + pageSize) : null;
      return HttpResponse.json({ items: sorted.slice(start, start + pageSize), next_cursor: next });
    }),
    http.post(url, async ({ request }) => {
      const body = (await request.json()) as Partial<Utensil> & { name: string };
      requests.push({ method: "POST", body });
      if (store.some((u) => u.name === body.name)) {
        const message = `A utensil named "${body.name}" already exists`;
        return failure("CONFLICT", 409, message, [{ path: ["name"], message }]);
      }
      const created = utensil(body.name, body);
      store.push(created);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.patch(`${url}/:id`, async ({ request, params }) => {
      const body = (await request.json()) as Partial<Utensil>;
      requests.push({ method: "PATCH", body });
      store = store.map((u) => (u.id === params.id ? { ...u, ...body } : u));
      return HttpResponse.json(store.find((u) => u.id === params.id));
    }),
    http.delete(`${url}/:id`, ({ params }) => {
      requests.push({ method: "DELETE" });
      store = store.filter((u) => u.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  );
}

beforeEach(() => {
  store = [
    utensil("Coupe", { capacity_ml: 180, description: "Vintage" }),
    utensil("Rocks"),
    utensil("Jigger", { kind: "tool" }),
  ];
  requests = [];
  useFakeApi();
});

const group = (name: string): HTMLElement => screen.getByRole("list", { name });
const rows = (name: string): string[] =>
  within(group(name))
    .getAllByRole("listitem")
    .map((li) => li.textContent);

async function open(): Promise<ReturnType<typeof renderWithProviders>> {
  const view = renderWithProviders("/utensils");
  await screen.findByRole("list", { name: "Glasses" });
  return view;
}

describe("UtensilsPage", () => {
  it("groups glasses and tools, with capacity and description", async () => {
    await open();
    expect(rows("Glasses")).toEqual(["Coupe180 ml · Vintage", "Rocks"]);
    expect(rows("Tools")).toEqual(["Jigger"]);
  });

  it("combines name search and kind across pages", async () => {
    store.push(utensil("Jigger glass"));
    useFakeApi(1);
    const { user } = renderWithProviders("/utensils");
    await screen.findByText("Coupe");
    await user.click(screen.getByRole("radio", { name: "Tools" }));
    expect(await screen.findByText("Jigger")).toBeVisible();

    const search = screen.getByRole("searchbox", { name: "Search utensils" });
    await user.type(search, "jigger glass");
    expect(await screen.findByText("No utensils match")).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Glasses" }));
    expect(await screen.findByText("Jigger glass")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();

    await user.clear(search);
    await user.click(screen.getByRole("radio", { name: "All" }));
    expect(await screen.findByText("Coupe")).toBeVisible();
  });

  it("restores filters from the URL, and clears them with the search when nothing matches", async () => {
    const { user, router } = renderWithProviders("/utensils?q=coupe&kind=tool");
    expect(await screen.findByText("No utensils match")).toBeVisible();
    const search = screen.getByRole("searchbox", { name: "Search utensils" });
    expect(search).toHaveValue("coupe");
    expect(screen.getByRole("radio", { name: "Tools" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByText("Coupe")).toBeVisible();
    expect(search).toHaveValue("");
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
    expect(router.state.location.search).toEqual({});
  });

  it("drops a malformed kind from the URL", async () => {
    renderWithProviders("/utensils?kind=spoon");
    expect(await screen.findByText("Jigger")).toBeVisible();
    expect(screen.getByRole("radio", { name: "All" })).toBeChecked();
  });

  it("hides an empty group and loads more pages", async () => {
    store = [utensil("Coupe"), utensil("Flute"), utensil("Rocks")];
    useFakeApi(2);
    const { user } = renderWithProviders("/utensils");
    await screen.findByRole("list", { name: "Glasses" });
    expect(screen.queryByRole("list", { name: "Tools" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(rows("Glasses")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });

  it("keeps the loaded pages when the next one fails, and retries it", async () => {
    store = [utensil("Coupe"), utensil("Flute"), utensil("Rocks")];
    useFakeApi(2);
    const { user } = renderWithProviders("/utensils");
    await screen.findByText("Coupe");
    server.use(http.get(url, () => failure("INTERNAL", 500, "Down"), { once: true }));
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    expect(rows("Glasses")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Retry loading more" }));
    await waitFor(() => expect(rows("Glasses")).toHaveLength(3));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an empty state, and a load error with a retry", async () => {
    let fail = true;
    server.use(http.get(url, () => (fail ? failure("INTERNAL", 500, "Down") : page([]))));
    const { user } = renderWithProviders("/utensils");
    expect(await screen.findByRole("alert")).toHaveTextContent("Down");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No utensils yet")).toBeInTheDocument();
  });

  it("hides edit actions from viewers", async () => {
    server.use(
      http.get("/api/me", () =>
        HttpResponse.json({ ...meFixture, bars: [{ ...meFixture.bars[0], role: "viewer" }] }),
      ),
    );
    await open();
    expect(screen.queryByRole("button", { name: "Add utensil" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Coupe" })).not.toBeInTheDocument();
  });

  it("deletes a utensil after confirmation", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Delete Jigger" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Jigger?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Deleted Jigger")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Tools" })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole("button", { name: "Delete Rocks" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(store).toHaveLength(2);
  });
});

describe("UtensilSheet", () => {
  it("closes without saving", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add utensil" }));
    await screen.findByRole("dialog", { name: "New utensil" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(requests).toEqual([]);
  });

  // Highball is added as a glass.
  it.each([
    ["q=high&kind=glass", true],
    ["q=coupe", false],
    ["kind=tool", false],
  ])("with ?%s, keeps the filters after adding a utensil: %s", async (filters, kept) => {
    const { user, router } = renderWithProviders(`/utensils?${filters}`);
    const search = await screen.findByRole("searchbox", { name: "Search utensils" });
    const before = router.state.location.search;
    await user.click(screen.getByRole("button", { name: "Add utensil" }));
    const sheet = await screen.findByRole("dialog", { name: "New utensil" });
    await user.type(within(sheet).getByLabelText("Name"), "Highball");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(await screen.findByText("Highball")).toBeVisible();
    expect(router.state.location.search).toEqual(kept ? before : {});
    if (!kept) expect(search).toHaveValue("");
  });

  it("adds a glass with its capacity", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add utensil" }));
    const sheet = await screen.findByRole("dialog", { name: "New utensil" });
    await user.type(within(sheet).getByLabelText("Name"), "Highball");
    await user.type(within(sheet).getByLabelText("Capacity (ml)"), "350");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Utensil added")).toBeInTheDocument();
    expect(requests[0]?.body).toEqual({
      name: "Highball",
      kind: "glass",
      capacity_ml: 350,
      description: null,
    });
    await waitFor(() => expect(rows("Glasses")).toContain("Highball350 ml"));
  });

  it("removes a utensil's picture when saved", async () => {
    byName("Rocks").image_id = byName("Rocks").id;
    server.use(
      http.delete(`${url}/:id/image`, () => {
        requests.push({ method: "DELETE image" });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Edit Rocks" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Rocks" });
    await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Utensil saved")).toBeInTheDocument();
    expect(requests.map((r) => r.method)).toEqual(["PATCH", "DELETE image"]);
  });

  it("drops the capacity when a glass is turned into a tool", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Edit Coupe" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Coupe" });
    expect(within(sheet).getByLabelText("Capacity (ml)")).toHaveValue(180);
    await choose(user, "Kind", "Tool");
    expect(within(sheet).queryByLabelText("Capacity (ml)")).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Utensil saved")).toBeInTheDocument();
    expect(requests[0]?.body).toMatchObject({ kind: "tool", capacity_ml: null });
    await waitFor(() => expect(rows("Tools")).toEqual(["CoupeVintage", "Jigger"]));
  });

  it("ignores an invalid capacity once the glass is turned into a tool", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add utensil" }));
    const sheet = await screen.findByRole("dialog", { name: "New utensil" });
    await user.type(within(sheet).getByLabelText("Name"), "Muddler");
    await user.type(within(sheet).getByLabelText("Capacity (ml)"), "0");
    await choose(user, "Kind", "Tool");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Utensil added")).toBeInTheDocument();
    expect(requests[0]?.body).toMatchObject({ name: "Muddler", kind: "tool", capacity_ml: null });
  });

  it("shows a duplicate name on the field and other errors in a toast", async () => {
    const { user } = await open();
    await user.click(screen.getByRole("button", { name: "Add utensil" }));
    const sheet = await screen.findByRole("dialog", { name: "New utensil" });
    await user.type(within(sheet).getByLabelText("Name"), "Rocks");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(
      await within(sheet).findByText('A utensil named "Rocks" already exists'),
    ).toBeInTheDocument();

    server.use(http.post(url, () => failure("INTERNAL", 500, "Disk full")));
    await user.clear(within(sheet).getByLabelText("Name"));
    await user.type(within(sheet).getByLabelText("Name"), "Other");
    await user.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(await screen.findByText("Could not save the utensil")).toBeInTheDocument();
    expect(byName("Rocks")).toBeTruthy();
  });
});
