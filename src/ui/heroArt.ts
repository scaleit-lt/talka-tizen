// Fork: the page's side of the hero artwork worker (src/heroArtWorker.ts, packaged as js/hero-art.js).
import { artworkReader } from "./artworkFetch.ts";
import { drawHeroArt, type HeroArt, type HeroArtSize } from "./heroArtDraw.ts";

/** Set by scripts/build.mjs in the lowered bundle only. */
declare const LEGACY_REGEX: true;
/** The worker as text, set by scripts/build.mjs in the modern bundle only. */
declare const HERO_ART_SOURCE: string;

export interface HeroArtOrder extends HeroArtSize { readonly id: number; readonly url: string }
export interface HeroArtAnswer { readonly id: number; readonly bitmap: ImageBitmap | undefined; readonly tints: HeroArt["tints"] }

/** After this many unreadable backdrops in a row (a server that refuses CORS), the page draws them as upstream does for the rest of the visit. */
const FAILURES_ALLOWED = 3;
const READ_TIMEOUT_MS = 10000;
const SCRIPT = "js/hero-art.js";

/**
 * Undefined until first asked for. A packaged app's page is `file://`, where Chromium by default refuses a worker from a file, so the bundled
 * text is tried next, and "page" is an engine that starts neither: the same drawing then runs here.
 */
let worker: Worker | "page" | undefined;
let sources: (() => string)[] | undefined;
let refused = false;
let failures = 0;
let orders = 0;
const waiting = new Map<number, { readonly order: HeroArtOrder; settle(answer: HeroArtAnswer): void }>();
/** The one backdrop being prepared: a newer one makes it stale. */
let current: { readonly id: number; cancel(): void } | undefined;

function drawHere(order: HeroArtOrder): () => void {
    const controller = new AbortController(), read = artworkReader();
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    const answer = (art: HeroArt | undefined): void => waiting.get(order.id)?.settle({ id: order.id, bitmap: art?.bitmap, tints: art?.tints });
    (read === undefined ? Promise.reject(new Error("no artwork reader")) : drawHeroArt(read, order.url, order, controller.signal))
        .then(answer, () => answer(undefined))
        .finally(() => clearTimeout(timer));
    return () => controller.abort();
}

function send(order: HeroArtOrder): () => void {
    const to = worker;
    if (to === undefined || to === "page") return drawHere(order);
    to.postMessage(order);
    return () => to.postMessage({ cancel: order.id });
}

function start(): void {
    sources ??= [() => SCRIPT, ...(typeof HERO_ART_SOURCE === "string" ? [() => URL.createObjectURL(new Blob([HERO_ART_SOURCE], { type: "text/javascript" }))] : [])];
    for (let source = sources.shift(); source !== undefined; source = sources.shift()) {
        try {
            const started = new Worker(source());
            started.addEventListener("message", (event: MessageEvent<HeroArtAnswer>) => waiting.get(event.data.id)?.settle(event.data));
            started.addEventListener("error", () => { if (worker === started) workerFailed(started); });
            worker = started;
            return;
        } catch { /* The next source, or the page. */ }
    }
    worker = "page";
}

/** The worker's script did not load or it threw outside an order: the next source takes over what it still owed. */
function workerFailed(failed: Worker): void {
    failed.terminate();
    start();
    for (const { order } of [...waiting.values()]) {
        const cancel = send(order);
        if (current?.id === order.id) current = { id: order.id, cancel };
    }
}

/** Whether backdrops can be prepared as finished bitmaps. False on the lowered build, whose engines lack what the drawing uses. */
export function heroArtAvailable(): boolean {
    if (refused || artworkReader() === undefined || (typeof LEGACY_REGEX !== "undefined" && LEGACY_REGEX)) return false;
    if (worker !== undefined) return true;
    if (typeof OffscreenCanvas !== "function" || typeof createImageBitmap !== "function") { refused = true; return false; }
    start();
    return true;
}

/** The art cropped, faded and sampled; undefined when the page must show it as an `<img>`, "stale" when nothing shows it any more. */
export function prepareHeroArt(url: string, size: HeroArtSize, wanted: () => boolean): Promise<HeroArt | "stale" | undefined> {
    const order: HeroArtOrder = { id: ++orders, url: new URL(url, document.baseURI).href, ...size };
    current?.cancel();
    return new Promise(resolve => {
        waiting.set(order.id, { order, settle: answer => {
            waiting.delete(order.id);
            const latest = current?.id === order.id;
            if (latest) current = undefined;
            if (!wanted()) { answer.bitmap?.close(); resolve("stale"); return; }
            if (answer.bitmap !== undefined) { failures = 0; resolve({ bitmap: answer.bitmap, tints: answer.tints }); return; }
            // A cancelled read is not a refusal, and its layer is on its way out.
            if (!latest) { resolve("stale"); return; }
            if (++failures >= FAILURES_ALLOWED) refused = true;
            resolve(undefined);
        } });
        current = { id: order.id, cancel: send(order) };
    });
}
