import assert from "node:assert/strict";
import { test } from "node:test";
import type { RequestSpec } from "../../src/api/http.ts";
import { TitleAhead, TITLE_REST_MS } from "../../src/ui/titleAhead.ts";

const spec = (path: `/${string}`): RequestSpec<string> => ({ method: "GET", path, retry: "safe", decode: body => `read ${String(body)}` });

function setup() {
    let now = 0, changes = 0, free = true;
    const due: { at: number; run: () => void }[] = [], asked: { path: string; signal: AbortSignal | undefined; answer: (body: unknown) => void; fail: () => void }[] = [];
    const clock = {
        now: () => now,
        schedule: (run: () => void, ms: number) => { const entry = { at: now + ms, run }; due.push(entry); return () => { const at = due.indexOf(entry); if (at >= 0) due.splice(at, 1); }; },
    };
    const ahead = new TitleAhead(clock, request => new Promise((resolve, reject) => {
        asked.push({ path: request.path, signal: request.signal, answer: resolve, fail: () => { reject(new Error("offline")); } });
    }), () => changes, () => free);
    const own: string[] = [];
    return {
        ahead, asked, own,
        rest: (id: string, next?: `/${string}`) => { ahead.rest(id, () => spec(`/${id}`), () => next === undefined ? undefined : spec(next)); },
        read: (path: `/${string}`) => ahead.read(spec(path), request => { own.push(request.path); return Promise.resolve("own"); }),
        async pass(ms: number) { now += ms; for (const entry of due.splice(0)) if (entry.at <= now) entry.run(); else due.push(entry); await settle(); },
        change() { changes++; }, busy(value: boolean) { free = !value; },
    };
}
const settle = async (): Promise<void> => { for (let index = 0; index < 5; index++) await Promise.resolve(); };

test("a title is read once the remote rests on it, and its opening uses that answer once", async () => {
    const t = setup();
    t.rest("a", "/a/seasons");
    await t.pass(TITLE_REST_MS - 1);
    assert.equal(t.asked.length, 0);
    await t.pass(1);
    assert.deepEqual(t.asked.map(({ path }) => path), ["/a"]);
    assert.equal(t.ahead.holds("a"), false);
    t.asked[0]?.answer("title"); await settle();
    assert.deepEqual(t.asked.map(({ path }) => path), ["/a", "/a/seasons"]);
    assert.equal(t.ahead.holds("a"), false, "its seasons are still on their way");
    t.asked[1]?.answer("seasons"); await settle();
    assert.equal(t.ahead.holds("a"), true);
    t.ahead.opening("a");
    assert.equal(await t.read("/a"), "read title");
    assert.equal(await t.read("/a/seasons"), "read seasons");
    assert.deepEqual(t.own, []);
    assert.equal(await t.read("/a"), "own", "the next read asks Silo");
});

test("an opening waits for the answer that is on its way", async () => {
    const t = setup();
    t.rest("a"); await t.pass(TITLE_REST_MS);
    t.ahead.opening("a");
    const read = t.read("/a");
    t.asked[0]?.answer("title");
    assert.equal(await read, "read title");
    assert.deepEqual([t.asked.length, t.own.length], [1, 0]);
});

test("passing over cards reads nothing; moving on stops a read", async () => {
    const t = setup();
    for (const id of ["a", "b", "c"]) { t.rest(id); await t.pass(TITLE_REST_MS - 50); }
    assert.equal(t.asked.length, 0);
    await t.pass(50);
    assert.deepEqual(t.asked.map(({ path }) => path), ["/c"]);
    t.rest("d");
    assert.equal(t.asked[0]?.signal?.aborted, true);
    assert.equal(await t.read("/c"), "own");
});

test("leaving the cards before the rest is over reads nothing, and coming back begins anew", async () => {
    const t = setup();
    t.rest("a"); t.ahead.leave();
    await t.pass(TITLE_REST_MS);
    assert.equal(t.asked.length, 0);
    t.rest("a"); await t.pass(TITLE_REST_MS);
    assert.equal(t.asked.length, 1);
    t.ahead.leave();
    assert.equal(t.asked[0]?.signal?.aborted, false, "a read on its way is kept");
});

test("a change, age, a failure or something more urgent leaves the read to the opening", async () => {
    for (const spoil of ["change", "age", "fail"] as const) {
        const t = setup();
        t.rest("a"); await t.pass(TITLE_REST_MS);
        if (spoil === "fail") t.asked[0]?.fail(); else t.asked[0]?.answer("title");
        await settle();
        if (spoil === "change") t.change();
        if (spoil === "age") await t.pass(61_000);
        assert.equal(t.ahead.holds("a"), false, spoil);
        assert.equal(await t.read("/a"), "own", spoil);
    }
    const t = setup();
    t.busy(true); t.rest("a"); await t.pass(TITLE_REST_MS);
    assert.equal(t.asked.length, 0);
    t.busy(false); await t.pass(TITLE_REST_MS);
    assert.equal(t.asked.length, 1);
    const slept = setup();
    slept.rest("a"); await slept.pass(3_600_000);
    assert.equal(slept.asked.length, 0, "waking the TV goes first");
    await slept.pass(TITLE_REST_MS);
    assert.equal(slept.asked.length, 1);
});

test("Home's header and the opening share one read", async () => {
    const t = setup();
    assert.equal(t.ahead.share(spec("/a")), undefined);
    t.rest("a");
    assert.equal(t.ahead.share(spec("/b")), undefined);
    const header = t.ahead.share(spec("/a"));
    await t.pass(TITLE_REST_MS);
    assert.equal(t.asked.length, 1, "asked for at once, and not again after the rest");
    t.asked[0]?.answer("title");
    assert.equal(await header, "read title");
    assert.equal(await t.read("/a"), "read title");
    assert.equal(t.own.length, 0);
});
