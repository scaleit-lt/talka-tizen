// Fork: the page's side of the hero artwork worker (src/heroArtWorker.ts, packaged as js/hero-art.js).
import { canReadArtwork } from "./artworkFetch.ts";
import type { Tints } from "./heroPalette.ts";

/** Set by scripts/build.mjs in the lowered bundle only. */
declare const LEGACY_REGEX: true;

export interface HeroArtOrder { readonly id: number; readonly url: string; readonly width: number; readonly height: number; readonly rtl: boolean }
export interface HeroArtAnswer { readonly id: number; readonly bitmap: ImageBitmap | undefined; readonly tints: Tints | undefined }
export interface HeroArt { readonly bitmap: ImageBitmap; readonly tints: Tints | undefined }

/** After this many unreadable backdrops in a row (a server that refuses CORS), the page draws them itself for the rest of the visit. */
const FAILURES_ALLOWED = 3;
const SCRIPT = "js/hero-art.js";

let worker: Worker | undefined;
let refused = false;
let failures = 0;
let orders = 0;
const waiting = new Map<number, (answer: HeroArtAnswer | undefined) => void>();
/** The one backdrop being prepared: a newer one makes it stale. */
let current: number | undefined;

function giveUp(): void {
    refused = true;
    worker?.terminate();
    worker = undefined;
    for (const settle of [...waiting.values()]) settle(undefined);
}

/** Whether backdrops can be prepared off the main thread. False on the lowered build, whose engines lack what the worker uses. */
export function heroArtAvailable(): boolean {
    if (refused || !canReadArtwork() || (typeof LEGACY_REGEX !== "undefined" && LEGACY_REGEX)) return false;
    if (worker !== undefined) return true;
    if (typeof Worker !== "function" || typeof OffscreenCanvas !== "function") { refused = true; return false; }
    try {
        worker = new Worker(SCRIPT);
        worker.addEventListener("message", (event: MessageEvent<HeroArtAnswer>) => waiting.get(event.data.id)?.(event.data));
        worker.addEventListener("error", giveUp);
        return true;
    } catch { refused = true; return false; }
}

/** The art cropped, faded and sampled; undefined when the page must draw it itself, "stale" when nothing shows it any more. */
export function prepareHeroArt(url: string, size: { readonly width: number; readonly height: number; readonly rtl: boolean }, wanted: () => boolean): Promise<HeroArt | "stale" | undefined> {
    if (worker === undefined) return Promise.resolve(undefined);
    const id = ++orders;
    if (current !== undefined) worker.postMessage({ cancel: current });
    current = id;
    worker.postMessage({ id, url: new URL(url, document.baseURI).href, ...size } satisfies HeroArtOrder);
    return new Promise(resolve => {
        waiting.set(id, answer => {
            waiting.delete(id);
            const latest = current === id;
            if (latest) current = undefined;
            if (!wanted()) { answer?.bitmap?.close(); resolve("stale"); return; }
            if (answer?.bitmap !== undefined) { failures = 0; resolve({ bitmap: answer.bitmap, tints: answer.tints }); return; }
            // A cancelled read is not a refusal, and its layer is on its way out.
            if (!latest && answer !== undefined) { resolve("stale"); return; }
            if (answer !== undefined && ++failures >= FAILURES_ALLOWED) giveUp();
            resolve(undefined);
        });
    });
}
