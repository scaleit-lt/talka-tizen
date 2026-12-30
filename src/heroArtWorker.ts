// Fork: reads, decodes, crops, fades and samples one Home backdrop away from the thread that answers the remote.
// Built as js/hero-art.js; src/ui/heroArt.ts is the page's side.
import { fadeTowardRows, fadeTowardText } from "./ui/heroFade.ts";
import type { HeroArtAnswer, HeroArtOrder } from "./ui/heroArt.ts";
import { rgbaPixels, SAMPLE_EDGE, samplePalette, thumbSize, type Tints } from "./ui/heroPalette.ts";

const READ_TIMEOUT_MS = 10000;
const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;

interface Scope {
    onmessage: ((event: MessageEvent<HeroArtOrder | { readonly cancel: number }>) => void) | null;
    postMessage(message: HeroArtAnswer, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as Scope;
const reads = new Map<number, AbortController>();

function canvas2d(width: number, height: number): [OffscreenCanvas, OffscreenCanvasRenderingContext2D] {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d");
    if (context === null) throw new Error("no 2D canvas");
    return [canvas, context];
}

/** The page's sampling: a 64 px copy redrawn at 24 x 24. */
function sample(art: ImageBitmap): Tints | undefined {
    const size = thumbSize(art.width, art.height);
    const [thumb, small] = canvas2d(size.width, size.height);
    small.imageSmoothingQuality = "medium";
    small.drawImage(art, 0, 0, size.width, size.height);
    const [, edge] = canvas2d(SAMPLE_EDGE, SAMPLE_EDGE);
    edge.drawImage(thumb, 0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
    return samplePalette(rgbaPixels(edge.getImageData(0, 0, SAMPLE_EDGE, SAMPLE_EDGE).data), SAMPLE_EDGE, SAMPLE_EDGE);
}

async function prepare(order: HeroArtOrder, signal: AbortSignal): Promise<{ bitmap: ImageBitmap; tints: Tints | undefined }> {
    const response = await fetch(order.url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_ARTWORK_BYTES) throw new Error("unreadable artwork");
    const body = await response.blob();
    if (body.size > MAX_ARTWORK_BYTES) throw new Error("oversized artwork");
    const art = await createImageBitmap(body);
    try {
        signal.throwIfAborted();
        const [canvas, context] = canvas2d(order.width, order.height);
        // `object-fit: cover`.
        const scale = Math.max(order.width / art.width, order.height / art.height);
        context.imageSmoothingQuality = "medium";
        context.drawImage(art, (order.width - art.width * scale) / 2, (order.height - art.height * scale) / 2, art.width * scale, art.height * scale);
        fadeTowardText(context, order.width, order.height, order.rtl);
        fadeTowardRows(context, order.width, order.height);
        return { tints: sample(art), bitmap: canvas.transferToImageBitmap() };
    } finally { art.close(); }
}

scope.onmessage = event => {
    const order = event.data;
    if ("cancel" in order) { reads.get(order.cancel)?.abort(); return; }
    const controller = new AbortController();
    reads.set(order.id, controller);
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    prepare(order, controller.signal)
        .then(art => scope.postMessage({ id: order.id, ...art }, [art.bitmap]), () => scope.postMessage({ id: order.id, bitmap: undefined, tints: undefined }, []))
        .finally(() => { clearTimeout(timer); reads.delete(order.id); });
};
