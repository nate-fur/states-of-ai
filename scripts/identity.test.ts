import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { GET } from "../src/app/api/bill/[state]/[number]/route";
import { evidenceHash } from "../src/lib/bill/evidence";
import { parseBill } from "../src/lib/bill/parse";
import { billKey, billLabel, billPath } from "../src/lib/bill/types";
import { fetchBillDetail } from "../src/components/bill/use-bill-detail";
import { getState } from "../src/lib/map/data";
import { buildDetail } from "../src/lib/map/derive";
import { buildDiff } from "../src/lib/map/diff";
import { loadLiveMapData } from "../src/lib/map/live";
import { detailParam, readerParam, readSelection } from "../src/lib/map/selection";

vi.mock("@/lib/bill/types", () => import("../src/lib/bill/types"));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/bill/load", () => import("../src/lib/bill/load"));
const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex", () => ({ convexUrl: () => "test", convexQuery: query }));
const modules = import.meta.glob("../convex/**/*.ts");
const bills = [
  { externalId: "2100942", session: "2025-2026 Regular Session", status: "enacted" },
  { externalId: "1559219", session: "2021-2022 Session", status: "proposed" },
] as const;
const ca = {
  ...getState("CA")!,
  bills: bills.map(({ externalId, session, status }) => ({
    externalId, session, s: status, n: "AB 1651", t: status, d: "Jan 1, 2026",
    tags: ["frontier"], hasText: true,
  })),
};

test("detail joins the correct session, rejects cross-state IDs and fails closed on ambiguous numbers", async () => {
  const t = convexTest(schema, modules);
  const legacy = { state: "CA", number: "AB 1651" };
  for (const bill of bills) {
    await t.run(async (ctx) => {
      await ctx.db.insert("bills", {
        ...legacy, ...bill, title: bill.status, date: "2026-01-01", url: "", shortTitle: "", gist: "",
        regulationAreas: ["frontier"], textHash: bill.externalId, changeHash: "",
      });
      await ctx.db.insert("billRegulationAreas", {
        state: "CA", externalId: bill.externalId, regulationArea: "frontier",
        summary: bill.session, textHash: bill.externalId, takeaways: [],
      });
    });
    if (bill.status === "enacted") {
      expect((await t.query(api.bills.detail, legacy))?.bill.externalId).toBe(bill.externalId);
    }
  }
  for (const bill of bills) {
    const result = await t.query(api.bills.detail, { state: "CA", externalId: bill.externalId });
    expect(result?.bill).toMatchObject(bill);
    expect(result?.regulationAreas.map((a) => a.summary)).toEqual([bill.session]);
  }
  expect(await t.query(api.bills.detail, legacy)).toBeNull();
  expect(await t.query(api.bills.detail, { state: "TX", externalId: "2100942" })).toBeNull();
  expect(await t.query(api.bills.detail, { ...legacy, externalId: "2100942" })).toBeNull();
});

test("detail withholds the wrong revision until a partial write is reconciled", async () => {
  const t = convexTest(schema, modules);
  const ref = { state: "CA", externalId: "2100942" };
  await t.run(async (ctx) => {
    await ctx.db.insert("bills", {
      ...ref, number: "AB 1651", session: bills[0].session, status: "enacted", title: "Test",
      date: "2026-08-22", url: "", shortTitle: "", gist: "", regulationAreas: [], textHash: "old", changeHash: "",
    });
    const storageId = await ctx.storage.store(new Blob(["revised"]));
    await ctx.db.insert("billTexts", { ...ref, storageId, mime: "text/html", chars: 7, textHash: "new" });
  });
  expect((await t.query(api.bills.detail, ref))?.text).toBeNull();
});

test("the API reserves numeric paths for IDs and never serves a mismatched response", async () => {
  const get = (number: string) => GET(new Request("https://example.com"), {
    params: Promise.resolve({ state: "ca", number }),
  });
  const bill = { ...bills[0], state: "CA", number: "AB 1651" };
  query.mockResolvedValue({ bill });
  const canonical = await get("2100942");
  expect(query).toHaveBeenCalledWith("bills:detail", { state: "CA", externalId: "2100942" });
  expect((await canonical.json()).bill).toEqual(bill);
  expect((await get("9999999")).status).toBe(404);
  const legacy = await get("AB 1651");
  expect(query).toHaveBeenLastCalledWith("bills:detail", { state: "CA", number: "AB 1651" });
  expect(legacy.headers.get("cache-control")).toBe("no-store");
  query.mockResolvedValue(null);
  expect((await get("AB 1651")).status).toBe(404);
});

test("the reader publishes only intact verified claim and quote pairs", async () => {
  const text = "SECTION 1. First.\n(a) Duty.\n(a) Exception.\n(b) Limit.";
  const claim = { title: "Limit", text: "Limit.", sectionIds: ["s1-b"] };
  const hash = await evidenceHash(claim, new Map(parseBill(text).map((l) => [l.id, l])));
  vi.stubGlobal("fetch", vi.fn(async () => new Response(text)));
  query.mockResolvedValue({
    bill: { ...bills[0], state: "CA", number: "AB 1651" },
    text: { url: "https://example.com/text" },
    regulationAreas: [{ regulationArea: "gov", summary: "", citationVersion: 2, takeaways: [
      { ...claim, evidenceHash: hash, sectionIds: ["s1-a", "s1-b", "missing"] },
      { ...claim, evidenceHash: hash },
      { ...claim, evidenceHash: hash, title: "Changed after approval" },
      claim,
    ] }],
  });
  const response = await GET(new Request("https://example.com"), {
    params: Promise.resolve({ state: "CA", number: "2100942" }),
  });
  expect((await response.json()).regulationAreas[0].takeaways).toEqual([claim]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(text.replace("Limit.", "Different provision."))));
  const changed = await GET(new Request("https://example.com"), {
    params: Promise.resolve({ state: "CA", number: "2100942" }),
  });
  expect((await changed.json()).regulationAreas[0].takeaways).toEqual([]);
});

test("live map projection keeps the session and ID with each display number", async () => {
  const rows: Record<string, unknown[]> = {
    "states:list": [{ code: "CA", name: "California" }],
    "bills:list": bills.map((bill) => ({
      ...bill, state: "CA", number: "AB 1651", date: "2026-01-01", regulationAreas: [],
    })),
  };
  query.mockImplementation(async (name: string) => rows[name] ?? []);
  const map = await loadLiveMapData();
  expect(map?.STATES[0].bills).toMatchObject(bills.map(({ externalId, session }) => ({
    externalId, session, n: "AB 1651",
  })));
});

test("map restores the right bill from either the bill rail or its policy area", () => {
  for (const { externalId, session } of bills) {
    const key = billKey("CA", externalId);
    for (const detail of [{ abbr: "CA", bill: externalId }, { abbr: "CA", k: "frontier" }]) {
      const params = new URLSearchParams({ d: detailParam(detail)!, r: readerParam(detail, key) });
      expect(readSelection(ca, params)).toEqual({ detail, key });
    }
    expect(buildDetail({ abbr: "CA", bill: externalId }, ca, [ca])).toMatchObject({
      label: "AB 1651", externalId, session,
    });
    expect(billPath({ state: "CA", externalId })).toBe(`/bill/CA/${externalId}`);
    expect(billLabel({ number: "AB 1651", session })).toContain(session);
  }
  const diff = buildDiff(ca, { ...getState("UT")!, bills: [] });
  expect(diff.bills.map((b) => b.externalId)).toEqual(["2100942", "1559219"]);
});

test("legacy map links only resolve a unique bill and area readers require membership", () => {
  const params = new URLSearchParams("d=bill%3AAB+1651&r=1");
  expect(readSelection(ca, params)).toEqual({ detail: null, key: null });
  expect(readSelection({ ...ca, bills: ca.bills.slice(0, 1) }, params)).toEqual({
    detail: { abbr: "CA", bill: "2100942" }, key: "CA:2100942",
  });
  expect(readSelection(ca, new URLSearchParams("d=k:other&r=bill:2100942")).key).toBeNull();
  expect(readSelection(ca, new URLSearchParams("d=bill:123&r=1")).detail).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

test("panel and reader share requests by ID, never by display number", async () => {
  const request = vi.fn(async (url: string) =>
    Response.json({ bill: { state: "CA", number: "AB 1651", externalId: url.split("/").at(-1) } }),
  );
  vi.stubGlobal("fetch", request);
  for (const { externalId } of bills) {
    const key = billKey("CA", externalId);
    const pending = fetchBillDetail(key);
    expect(fetchBillDetail(key)).toBe(pending);
    expect((await pending)?.bill.externalId).toBe(externalId);
  }
  expect(await fetchBillDetail("CA:AB 1651")).toBeNull();
  expect(request.mock.calls).toEqual([["/api/bill/CA/2100942"], ["/api/bill/CA/1559219"]]);
});
