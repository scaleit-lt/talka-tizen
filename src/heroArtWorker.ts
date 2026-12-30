// Fork: prepares Home backdrops (src/ui/heroArtDraw.ts) away from the thread that answers the remote.
// Built as js/hero-art.js; src/ui/heroArt.ts is the page's side.
import type { HeroArtAnswer, HeroArtOrder } from "./ui/heroArt.ts";
import { drawHeroArt } from "./ui/heroArtDraw.ts";

const READ_TIMEOUT_MS = 10000;

interface Scope {
    onmessage: ((event: MessageEvent<HeroArtOrder | { readonly cancel: number }>) => void) | null;
    postMessage(message: HeroArtAnswer, transfer: Transferable[]): void;
}
const scope = globalThis as unknown as Scope;
const reads = new Map<number, AbortController>();

scope.onmessage = event => {
    const order = event.data;
    if ("cancel" in order) { reads.get(order.cancel)?.abort(); return; }
    const controller = new AbortController();
    reads.set(order.id, controller);
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    drawHeroArt((url, init) => fetch(url, init), order.url, order, controller.signal)
        .then(art => scope.postMessage({ id: order.id, ...art }, [art.bitmap]), () => scope.postMessage({ id: order.id, bitmap: undefined, tints: undefined }, []))
        .finally(() => { clearTimeout(timer); reads.delete(order.id); });
};
