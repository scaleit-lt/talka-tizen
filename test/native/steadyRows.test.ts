import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card, HomeSection } from "../../src/contracts/v2/catalog.ts";
import { steadyRows } from "../../src/ui/steadyRows.ts";

const NOW = Date.UTC(2026, 11, 30), LATER = NOW / 1000 + 6 * 3600;
const card = (id: string, extra: object = {}, sig = "a", exp = LATER): Card => ({ id, title: id, posterUrl: `/api/v2/artwork/items/${id}/poster/w300.webp?width=300&exp=${exp}&sig=${sig}`, ...extra }) as unknown as Card;
const row = (id: string, items: Card[], extra: object = {}): HomeSection => ({ id, title: id, items, ...extra }) as unknown as HomeSection;

test("an answer with only new signatures leaves the rows as they are", () => {
    const shown = [row("one", [card("a"), card("b")]), row("two", [card("c")])];
    assert.equal(steadyRows(shown, [row("one", [card("a", {}, "z", LATER + 60), card("b", {}, "y")]), row("two", [card("c", {}, "x")])], NOW), shown);
});

test("only what changed is new", () => {
    const shown = [row("one", [card("a"), card("b")]), row("two", [card("c")])];
    const next = steadyRows(shown, [row("one", [card("a", { played: true }, "z"), card("b", {}, "z")]), row("two", [card("c", {}, "z")])], NOW);
    assert.notEqual(next, shown);
    assert.notEqual(next[0], shown[0]);
    assert.notEqual(next[0]?.items[0], shown[0]?.items[0]);
    assert.equal(next[0]?.items[1], shown[0]?.items[1]);
    assert.equal(next[1], shown[1]);
});

test("another picture, another size, a new title, order and row are all changes", () => {
    const shown = [row("one", [card("a"), card("b")])];
    const poster = { posterUrl: `/api/v2/artwork/items/a/poster/other.webp?width=300&exp=${LATER}&sig=a` };
    const size = { posterUrl: `/api/v2/artwork/items/a/poster/w300.webp?width=500&exp=${LATER}&sig=a` };
    for (const next of [[row("one", [card("a", poster), card("b")])], [row("one", [card("a", size), card("b")])], [row("one", [card("b"), card("a")])], [row("one", [card("a")])], [row("one", [card("a"), card("b")], { title: "Two" })], []])
        assert.notEqual(steadyRows(shown, next, NOW), shown);
    const two = [row("one", [card("a")]), row("two", [card("b")])];
    assert.deepEqual(steadyRows(two, [two[1]!, two[0]!], NOW).map(section => section.id), ["two", "one"]);
});

test("an address that is about to end, or does not say when, gives way to the new one", () => {
    const soon = [row("one", [card("a", {}, "a", NOW / 1000 + 600)])];
    const fresh = card("a", {}, "b");
    assert.equal(steadyRows(soon, [row("one", [fresh])], NOW)[0]?.items[0], fresh);
    const silent = [row("one", [card("a", { posterUrl: "/art/a.webp?sig=1" })])];
    const next = card("a", { posterUrl: "/art/a.webp?sig=2" });
    assert.equal(steadyRows(silent, [row("one", [next])], NOW)[0]?.items[0], next);
    const stored = (date: string, sign: string): Card => card("a", { posterUrl: `https://s3.test/a.webp?X-Amz-Date=${date}&X-Amz-Expires=86400&X-Amz-Signature=${sign}` });
    const amazon = [row("one", [stored("20261229T230000Z", "1")])];
    assert.equal(steadyRows(amazon, [row("one", [stored("20261230T000000Z", "2")])], NOW), amazon);
});
