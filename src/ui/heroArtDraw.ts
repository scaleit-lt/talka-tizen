// Fork: reads, decodes, crops, fades and samples one Home backdrop. It needs no DOM: the worker (src/heroArtWorker.ts) runs it, and so does the
// page (src/ui/heroArt.ts) on a TV that will not start a worker from a packaged app.
import { fadeTowardRows, fadeTowardText } from "./heroFade.ts";
import { rgbaPixels, SAMPLE_EDGE, samplePalette, thumbSize, type Tints } from "./heroPalette.ts";

const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;

export interface HeroArtSize { readonly width: number; readonly height: number; readonly rtl: boolean }
export interface HeroArt { readonly bitmap: ImageBitmap; readonly tints: Tints | undefined }
export type ReadArt = (url: string, init: RequestInit) => Promise<Response>;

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

export async function drawHeroArt(read: ReadArt, url: string, order: HeroArtSize, signal: AbortSignal): Promise<HeroArt> {
    const response = await read(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal });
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
