import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import type { Browser, Page } from "playwright";
import { suiteBrowser } from "./support/tv.ts";

const browser = suiteBrowser();
let bundle = "";
before(async () => {
    const fixture = await build({ entryPoints: [new URL("../../src/ui/heroBackdrop.ts", import.meta.url).pathname], bundle: true, format: "iife", globalName: "HeroFixture", target: "chrome108", write: false });
    bundle = fixture.outputFiles[0]?.text ?? "";
});
after(async () => { await browser.close(); });

async function page(): Promise<Page> {
    const tab = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await tab.setContent("<html><body style='margin:0;background:#000'></body></html>");
    await tab.addScriptTag({ content: bundle });
    return tab;
}

const flat = (r: number, g: number, b: number): { r: number; g: number; b: number } => ({ r, g, b });
const TINTS = [
    { base: flat(0.09, 0.1, 0.08), accent: flat(0.39, 0.18, 0.11), shadow: flat(0.02, 0.04, 0.07), corners: { topLeading: flat(0.2, 0.08, 0.08), topTrailing: flat(0.08, 0.16, 0.4), bottomTrailing: flat(0.4, 0.2, 0.05), bottomLeading: flat(0.28, 0.1, 0.4) } },
    { base: flat(0.22, 0.05, 0.05), accent: flat(0.22, 0.2, 0.02), shadow: flat(0.07, 0.01, 0.01), corners: { topLeading: flat(0.2, 0, 0), topTrailing: flat(0.4, 0.08, 0), bottomTrailing: flat(0.1, 0.4, 0.34), bottomLeading: flat(0.4, 0.4, 0.4) } },
    { base: flat(0.03, 0.12, 0.2), accent: flat(0.05, 0.22, 0.12), shadow: flat(0, 0.03, 0.07), corners: { topLeading: flat(0.2, 0.2, 0.2), topTrailing: flat(0, 0.12, 0.4), bottomTrailing: flat(0, 0, 0), bottomLeading: flat(0.05, 0.4, 0.2) } },
];

/**
 * The wash as Chromium draws TVHeroAmbientRenderer's layers from CSS (silo-apple c5453eae): black, then each corner's colour at full strength
 * fading to nothing over 4/3 of the screen's width and height (TVBackdropCornerWash.reach), bottom-trailing first and top-leading last,
 * against the bitmap, compared pixel by pixel in the page.
 */
async function washDifference(tab: Page, index: number | undefined): Promise<{ max: number; mean: number; over2: number; bias: number }> {
    const shoot = async (): Promise<string> => (await tab.screenshot({ clip: { x: 0, y: 0, width: 1920, height: 1080 } })).toString("base64");
    await tab.evaluate(([index, tints]) => {
        const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
        const chosen = index === undefined ? undefined : tints[index];
        const css = document.createElement("div");
        css.id = "css";
        // CSS lists the topmost layer first.
        const corner = (rgb: { r: number; g: number; b: number }, at: string): string => `radial-gradient(2560px 1440px at ${at}, ${fixture.cssColor(rgb, 1)}, ${fixture.cssColor(rgb, 0)})`;
        const layers = chosen === undefined ? [] : [corner(chosen.corners.topLeading, "0% 0%"), corner(chosen.corners.topTrailing, "100% 0%"), corner(chosen.corners.bottomLeading, "0% 100%"), corner(chosen.corners.bottomTrailing, "100% 100%")];
        css.style.cssText = `position:fixed;left:0;top:0;width:1920px;height:1080px;background:${[...layers, "#000"].join(", ")}`;
        document.body.replaceChildren(css);
    }, [index, TINTS] as const);
    const css = await shoot();
    await tab.evaluate(([index, tints]) => {
        const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
        const chosen = index === undefined ? undefined : tints[index];
        const wash = new fixture.HeroWash({ now: () => Date.now(), schedule: (run, ms) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); } });
        wash.element.style.cssText = "position:fixed;left:0;top:0;width:1920px;height:1080px";
        wash.show(chosen, false);
        document.body.replaceChildren(wash.element);
    }, [index, TINTS] as const);
    const bitmap = await shoot();
    return tab.evaluate(async ([a, b]) => {
        const read = async (data: string): Promise<Uint8ClampedArray> => {
            const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext("2d");
            if (context === null) throw new Error("no canvas");
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const [first, second] = [await read(a), await read(b)];
        let max = 0, total = 0, over2 = 0, signed = 0;
        for (let i = 0; i < first.length; i += 4) for (let channel = 0; channel < 3; channel++) {
            const signedDifference = (second[i + channel] ?? 0) - (first[i + channel] ?? 0);
            const difference = Math.abs(signedDifference);
            max = Math.max(max, difference);
            if (difference > 2) over2++;
            total += difference;
            signed += signedDifference;
        }
        const values = first.length / 4 * 3;
        return { max, mean: total / values, over2: over2 / values, bias: signed / values };
    }, [css, bitmap] as const);
}

// Four stacked 8-bit layers on a bitmap at half the resolution, against Chromium's CSS gradients, differ by rounding: the bitmap runs about 0.4 to
// 0.5 of a level darker on average (the same in every part of the screen, so it is not geometry), within 4 levels, and under 0.4% of channel values
// are more than 2 apart. The bounds leave a little room; a wrong reach, order or centre is tens of levels, which the mutation checks in #669 showed.
const MAX_LEVELS = 4;
const MAX_BIAS = 0.6;
const MAX_MEAN = 0.75;
const MAX_OVER_2 = 0.005;
for (const index of [undefined, 0, 1, 2]) test(`the bitmap wash draws the four corner glows' pixels (${index === undefined ? "no tint" : `tint ${index}`})`, async () => {
    const tab = await page();
    try {
        const difference = await washDifference(tab, index);
        assert.ok(difference.max <= MAX_LEVELS && difference.over2 < MAX_OVER_2 && difference.mean < MAX_MEAN && Math.abs(difference.bias) <= MAX_BIAS, `largest channel difference ${difference.max}, over 2 ${difference.over2}, mean ${difference.mean.toFixed(3)}, bias ${difference.bias.toFixed(3)}`);
    } finally { await tab.context().close(); }
});

/**
 * Right to left (Codex P2 on #675). TVHeroAmbientWash draws the wash as a bitmap with `Image(decorative:)` at the corners' unit-square centres, and
 * neither the bitmap nor those numbers mirror: rendering that image under `\.layoutDirection = .rightToLeft` on macOS leaves its physical left
 * on the left (the SwiftUI `EllipticalGradient` beneath it does mirror, but the opaque bitmap covers it). So in Arabic the top-leading corner and
 * its 0.2 cap stay at the physical top-left, while the art and the marquee move right; this pins that, so a later change cannot mirror the wash
 * by accident. It is a reading of Apple's source and a macOS render, not an Apple TV capture.
 */
test("the wash keeps its physical corners in a right-to-left page, as Apple's bitmap does", async () => {
    const tab = await page();
    try {
        const shoot = async (direction: "ltr" | "rtl"): Promise<readonly number[]> => {
            await tab.evaluate(([direction, tints]) => {
                document.documentElement.dir = direction;
                const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
                const wash = new fixture.HeroWash({ now: () => 0, schedule: () => () => undefined });
                wash.element.style.cssText = "position:fixed;left:0;top:0;width:1920px;height:1080px";
                wash.show(tints[0], false);
                document.body.replaceChildren(wash.element);
            }, [direction, TINTS] as const);
            const png = (await tab.screenshot({ clip: { x: 0, y: 0, width: 1920, height: 1080 } })).toString("base64");
            // The top-left and top-right corners, and the screen's middle, as RGB triples.
            return tab.evaluate(async data => {
                const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
                const canvas = document.createElement("canvas");
                canvas.width = image.width;
                canvas.height = image.height;
                const context = canvas.getContext("2d");
                if (context === null) throw new Error("no canvas");
                context.drawImage(image, 0, 0);
                return [[2, 2], [1917, 2], [960, 540]].flatMap(([x, y]) => Array.from(context.getImageData(x ?? 0, y ?? 0, 1, 1).data).slice(0, 3));
            }, png);
        };
        const [left, right] = [await shoot("ltr"), await shoot("rtl")];
        assert.deepEqual(right, left, "the same pixels in a right-to-left page");
        assert.notDeepEqual(left.slice(0, 3), left.slice(3, 6), "the two top corners carry different colours, so the check can tell them apart");
        // The top-leading corner is the darkest (value 0.2) and sits at the physical left.
        assert.ok(Math.max(...left.slice(0, 3)) < Math.max(...left.slice(3, 6)), "the darker top-leading colour is at the physical left");
    } finally { await tab.context().close(); }
});

/** What the wash shows, read through a copy because its canvas takes finished bitmaps, at five points, as RGB triples: the middle and near each corner. */
const VISIBLE = `(wash => { const shown = wash.element.querySelector("canvas"), canvas = document.createElement("canvas"); canvas.width = shown.width; canvas.height = shown.height; canvas.getContext("2d").drawImage(shown, 0, 0); return [[.5, .5], [.04, .07], [.96, .93], [.04, .93], [.96, .07]].flatMap(([x, y]) => Array.from(canvas.getContext("2d").getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data).slice(0, 3)); })`;

test("a new wash blends from the old one on one small canvas, along CSS ease-in-out, and stops drawing at 0.7 s", async () => {
    const tab = await page();
    try {
        const result = await tab.evaluate(([tints, visible]) => {
            const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
            const read = (0, eval)(visible) as (wash: InstanceType<typeof fixture.HeroWash>) => number[];
            let time = 0, next: (() => void) | undefined;
            const delays: number[] = [];
            const wash = new fixture.HeroWash({ now: () => time, schedule: (run, ms) => { delays.push(ms); next = run; return () => { next = undefined; }; } });
            document.body.replaceChildren(wash.element);
            wash.show(tints[0], false);
            const canvas = wash.element.querySelector("canvas");
            const from = read(wash), idle = delays.length;
            const other = new fixture.HeroWash({ now: () => 0, schedule: () => () => undefined });
            other.show(tints[1], false);
            const to = read(other);
            wash.show(tints[1], true);
            const steps: { time: number; shown: number[]; count: number; same: boolean }[] = [];
            const record = (): void => { steps.push({ time, shown: read(wash), count: wash.element.querySelectorAll("canvas").length, same: wash.element.querySelector("canvas") === canvas }); };
            record();
            while (next !== undefined && time < 2000) { const run = next; next = undefined; time += delays.at(-1) ?? 0; run(); record(); }
            // The browser's own ease-in-out, not the code under test.
            const probe = document.createElement("div");
            document.body.appendChild(probe);
            const animation = probe.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: "ease-in-out", fill: "both" });
            animation.pause();
            const alphas = steps.map(step => { animation.currentTime = Math.min(700, step.time); return Number(getComputedStyle(probe).opacity); });
            return { from, to, idle, steps, alphas, pixels: (canvas?.width ?? 0) * (canvas?.height ?? 0) };
        }, [TINTS, VISIBLE] as const);
        assert.equal(result.idle, 0, "a wash that does not fade schedules nothing");
        assert.ok(result.pixels <= 1920 * 1080 / 60, `${result.pixels} pixels to upload a step`);
        assert.ok(result.steps.length >= 20, "the blend is redrawn at least 28 times a second");
        for (const [index, step] of result.steps.entries()) {
            assert.deepEqual([step.count, step.same], [1, true], "one canvas throughout: two full-screen layers cost the TV frames (#674)");
            const alpha = result.alphas[index] ?? 0;
            for (const [channel, value] of step.shown.entries()) {
                const expected = (1 - alpha) * (result.from[channel] ?? 0) + alpha * (result.to[channel] ?? 0);
                assert.ok(Math.abs(value - expected) <= 2, `at ${step.time} ms value ${channel}: ${value} against ${expected.toFixed(1)}`);
            }
        }
        const last = result.steps.at(-1);
        assert.ok(last !== undefined && last.time === 700, `the last draw is at ${last?.time} ms`);
        assert.deepEqual(last.shown, result.to, "it ends on the new wash exactly");
    } finally { await tab.context().close(); }
});

/** Codex P2 on #674: moving across cards every 200 to 300 ms must not make the wash darken or jump at a swap. */
test("swaps 250 ms apart never darken or jump the visible wash, nor add a canvas", async () => {
    const tab = await page();
    try {
        const steps = await tab.evaluate(([tints, visible]) => {
            const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
            const read = (0, eval)(visible) as (wash: InstanceType<typeof fixture.HeroWash>) => number[];
            let time = 0, next: { run: () => void; at: number } | undefined;
            const wash = new fixture.HeroWash({ now: () => time, schedule: (run, ms) => { next = { run, at: time + ms }; return () => { next = undefined; }; } });
            document.body.replaceChildren(wash.element);
            wash.show(tints[0], false);
            const result: { jump: number; moved: number; count: number }[] = [];
            for (let swap = 1; swap <= 8; swap++) {
                const end = swap * 250, start = read(wash);
                while (next !== undefined && next.at <= end) { const due: { run: () => void; at: number } = next; next = undefined; time = due.at; due.run(); }
                const before = read(wash);
                wash.show(tints[swap % 3], true);
                const after = read(wash);
                result.push({
                    jump: Math.max(...before.map((value, index) => Math.abs(value - (after[index] ?? 0)))),
                    moved: Math.max(...before.map((value, index) => Math.abs(value - (start[index] ?? 0)))),
                    count: wash.element.querySelectorAll("canvas").length,
                });
                time = end;
            }
            return result;
        }, [TINTS, VISIBLE] as const);
        for (const [index, step] of steps.entries()) {
            assert.equal(step.count, 1);
            assert.ok(step.jump <= 1, `swap ${index + 1}: the visible wash jumped by ${step.jump} levels`);
            if (index > 0) assert.ok(step.moved > 3, `swap ${index + 1}: the fade was under way, so the check can tell`);
        }
    } finally { await tab.context().close(); }
});

test("hero wash skips the top-trailing corner for wide backdrops and draws corner glow plus shadow for framed covers", async () => {
    const tab = await page();
    try {
        const result = await tab.evaluate(async ([tints]) => {
            const fixture = Reflect.get(window, "HeroFixture") as typeof import("../../src/ui/heroBackdrop.ts");
            const source = document.createElement("canvas");
            source.width = 16;
            source.height = 24;
            const srcContext = source.getContext("2d");
            if (srcContext !== null) {
                srcContext.fillStyle = "#ff4422";
                srcContext.fillRect(0, 0, source.width, source.height);
            }
            const samplePoint = (shown: HTMLCanvasElement, x: number, y: number): number[] => {
                const canvas = document.createElement("canvas");
                canvas.width = shown.width;
                canvas.height = shown.height;
                canvas.getContext("2d")?.drawImage(shown, 0, 0);
                return Array.from(canvas.getContext("2d")?.getImageData(Math.floor(x * canvas.width / 1920), Math.floor(y * canvas.height / 1080), 1, 1).data ?? []).slice(0, 3);
            };

            const shown = (options: Parameters<InstanceType<typeof fixture.HeroWash>["show"]>[2]): HTMLCanvasElement => {
                const wash = new fixture.HeroWash({ now: () => 0, schedule: () => () => undefined });
                wash.show(tints[0], false, options);
                return wash.element.lastElementChild as HTMLCanvasElement;
            };
            const wide = shown({ includesTopTrailing: false });
            const wideTopRight = samplePoint(wide, 1916, 4);

            const fourCorners = shown({ includesTopTrailing: true });
            const coverTopRight = samplePoint(fourCorners, 1916, 4);

            const withCover = shown({ includesTopTrailing: true, cover: { aspect: "poster", rtl: false, source } });
            const coverRect = fixture.coverFrame("poster", false);
            const aroundGlow = samplePoint(withCover, coverRect.left - 32, coverRect.top + coverRect.height / 2);
            const baselineAround = samplePoint(fourCorners, coverRect.left - 32, coverRect.top + coverRect.height / 2);
            const insideCover = samplePoint(withCover, coverRect.left + coverRect.width / 2, coverRect.top + coverRect.height / 2);
            const baselineInside = samplePoint(fourCorners, coverRect.left + coverRect.width / 2, coverRect.top + coverRect.height / 2);
            return { wideTopRight, coverTopRight, aroundGlow, baselineAround, insideCover, baselineInside };
        }, [TINTS] as const);

        assert.notDeepEqual(result.wideTopRight, result.coverTopRight);
        assert.ok((result.coverTopRight[2] ?? 0) > (result.wideTopRight[2] ?? 0), "cover mode keeps the blue top-trailing wash");
        assert.ok((result.aroundGlow[0] ?? 0) > (result.baselineAround[0] ?? 0), "cover glow brightens around the frame");
        assert.ok((result.insideCover[0] ?? 0) >= (result.baselineInside[0] ?? 0));
    } finally { await tab.context().close(); }
});
