// Fork: Home's backdrop prepared as a finished bitmap (src/ui/heroArt.ts): by the worker, by the page where a worker will not start, and
// shown as upstream's `<img>` where the art cannot be read again.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { build } from "esbuild";
import { FakeHome } from "../native/support/fakeHome.ts";
import { afterPaint, openTv, suiteBrowser, type Tv } from "./support/tv.ts";

const browser = suiteBrowser();
after(async () => { await browser.close(); });

const script = build({ entryPoints: [new URL("../../src/heroArtWorker.ts", import.meta.url).pathname], bundle: true, format: "iife", target: "chrome108", write: false })
    .then(result => result.outputFiles[0]?.text ?? "");

function catalog(): FakeHome {
    const home = new FakeHome();
    const route = home.route.bind(home);
    home.route = (method, path, profile, body) => {
        const reply = route(method, path, profile, body);
        if (!path.startsWith("/home/sections") || reply?.status !== 200) return reply;
        const response = reply.body as { sections: { items: Record<string, unknown>[] }[] };
        return { ...reply, body: { ...response, sections: response.sections.map(row => ({ ...row, items: row.items.map(item => ({ ...item, backdrop_url: `/art/bd-${encodeURIComponent(String(item.content_id))}.png` })) })) } };
    };
    return home;
}

interface Shown { readonly art: string | undefined; readonly prepared: boolean; readonly points: number[][]; readonly image: string | null; readonly reads: string[] }

/** Home with a red-and-blue backdrop on every card: what the marquee shows, after `moves` presses of Right. */
async function home(how: "worker" | "page" | "unreadable", moves = 0): Promise<Shown> {
    const tv: Tv = await openTv(browser, { app: "browse" });
    const reads: string[] = [];
    try {
        const code = await script;
        await tv.page.route("**/js/hero-art.js", route => how === "page" ? route.fulfill({ status: 404, body: "" }) : route.fulfill({ contentType: "text/javascript", body: code }));
        const picture = Buffer.from(await tv.page.evaluate(() => {
            const canvas = document.createElement("canvas");
            canvas.width = 1920; canvas.height = 1080;
            const context = canvas.getContext("2d");
            if (context === null) throw new Error("no canvas");
            context.fillStyle = "#c82020"; context.fillRect(0, 0, 960, 1080);
            context.fillStyle = "#2030c8"; context.fillRect(960, 0, 960, 1080);
            return canvas.toDataURL("image/png").split(",")[1] ?? "";
        }), "base64");
        await tv.page.route("**/art/bd-*", async route => {
            const type = route.request().resourceType();
            reads.push(type);
            if (how === "unreadable" && type !== "image") { await route.abort(); return; }
            await route.fulfill({ contentType: "image/png", body: picture });
        });
        await tv.page.evaluate(() => window.browseHarness.useArtworkFetch());
        tv.fake.catalog = catalog();
        await tv.page.evaluate(() => window.browseHarness.connect());
        await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
        tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
        await tv.jump(5000);
        await tv.eventually(async () => await tv.page.evaluate(() => window.browseHarness.loginPhase) === "signed_in", "sign in");
        await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner"));
        await tv.page.evaluate(() => window.browseHarness.mount());
        const frame = tv.page.locator(".skyline-marquee-art:not(.skyline-outgoing) .skyline-art-frame");
        const loaded = (): Promise<void> => tv.eventually(async () => await frame.getAttribute("data-art") === "loaded", "the backdrop is shown");
        await loaded();
        for (let move = 0; move < moves; move++) {
            await tv.page.keyboard.press("ArrowRight");
            await tv.jump(700);
            await loaded();
        }
        await afterPaint(tv);
        return await frame.evaluate((node, reads) => {
            const canvas = node.querySelector<HTMLCanvasElement>("canvas.skyline-backdrop:not(.hero-art-thumbhash)");
            const copy = document.createElement("canvas");
            copy.width = canvas?.width ?? 1; copy.height = canvas?.height ?? 1;
            const context = copy.getContext("2d");
            if (canvas !== null) context?.drawImage(canvas, 0, 0);
            // Solid art, the edge that fades toward the text, and the edge that fades toward the rows.
            const points = [[1100, 100], [300, 100], [4, 100], [1100, 750]].map(([x, y]) => Array.from(context?.getImageData(x ?? 0, y ?? 0, 1, 1).data ?? []));
            return { art: (node as HTMLElement).dataset.art, prepared: node.classList.contains("hero-art-prepared") && canvas !== null, points, image: node.querySelector("img")?.getAttribute("src") ?? null, reads };
        }, reads);
    } finally { await tv.page.context().close(); }
}

test("the worker and the page prepare the same backdrop, cropped and faded, with no image element drawn", async () => {
    const byWorker = await home("worker"), byPage = await home("page");
    for (const [how, shown] of [["worker", byWorker], ["page", byPage]] as const) {
        assert.deepEqual([shown.art, shown.prepared, shown.image], ["loaded", true, null], how);
        const [solid, , text, rows] = shown.points;
        assert.deepEqual(solid, [32, 48, 200, 255], `${how}: the art is opaque away from its edges`);
        assert.ok((text?.[3] ?? 255) < 10, `${how}: it is clear at the text`);
        assert.ok((rows?.[3] ?? 255) < 30, `${how}: it is nearly clear at the rows`);
    }
    assert.deepEqual(byPage.points, byWorker.points);
});

test("art that cannot be read again is shown as an image", async () => {
    const shown = await home("unreadable", 5);
    assert.deepEqual([shown.art, shown.prepared], ["loaded", false]);
    assert.match(shown.image ?? "", /\/art\/bd-/);
    assert.ok(shown.reads.some(type => type !== "image"), "reading it was tried");
});
