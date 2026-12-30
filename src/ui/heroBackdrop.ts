// The Skyline page backdrop behind Home, For You and library landings. Ported (AGPL-3.0-or-later) from
// silo-apple 1a7cceeaf3b2bfc4f889c00487d19b2c6f843940 `tvOS/Components/TVRootHeroBackdrop.swift`
// (TVBackdropArtworkLayout, TVBackdropArtworkFadeMask, TVBackdropTintWash, the 190pt top scrim) and
// `Components/HeroBackdropPalette.swift` (the sampled base, accent and shadow tints):
// - The art is a 64% x 70% block in the top-right corner, fading toward the leading edge and the bottom.
// - The rest of the page carries colours sampled from that art over black, never a uniform black wash.
// - Apple samples a 64px decode redrawn at 24 x 24; Tizen samples the backdrop it already loaded the same
//   way, else the card's backdrop ThumbHash, else the page stays black (Apple's fallback when sampling fails).
// - Home and library pages wash each screen corner with a colour from the same quarter of the art, as silo-apple
//   c5453eae (#1218) does (`HeroBackdropPalette.sampleCorners`, `TVBackdropCornerWash`, `TVHeroAmbientRenderer`); item
//   details keep the base, accent and shadow wash.

import { decodeThumbhash } from "./thumbhash.ts";
import { el, onDecoded } from "./screen.ts";
import { artworkMark } from "./defaultArtwork.ts";
import { artworkBitmap, canReadArtwork } from "./artworkFetch.ts";
import { rowsStill } from "./artworkQueue.ts";
import { heroArtAvailable, prepareHeroArt } from "./heroArt.ts";
import { fadeTowardRows, fadeTowardText } from "./heroFade.ts";
import { rgbaPixels, SAMPLE_EDGE, samplePalette, thumbSize, type RGB, type Tints } from "./heroPalette.ts";
import { performanceMode } from "./performanceMode.ts";
import type { Clock } from "../api/clock.ts";
import { documentIsRightToLeft } from "../i18n/direction.ts";
import type { HeroEnrichmentState } from "./homeEnrichment.ts";

export { hsv, sampleCorners, samplePalette } from "./heroPalette.ts";
export type { Corners, RGB, Tints } from "./heroPalette.ts";
export type CoverAspect = "poster" | "square";

export interface HeroArtwork {
    readonly url: string;
    readonly thumbhash: string | undefined;
    readonly coverAspect?: CoverAspect | undefined;
}

export interface HeroArtworkResolutionInput {
    readonly sectionBackdrop: HeroArtwork | undefined;
    readonly fallback: HeroArtwork | undefined;
    readonly prefersEnrichedBackdrop: boolean;
    readonly canLoadEnrichment: boolean;
    readonly enrichmentState: HeroEnrichmentState;
    readonly enrichedBackdrop: HeroArtwork | undefined;
}

/** Pure hero artwork selection (TVHeroArtworkResolver.resolve in TVFocusMarquee.swift). */
export function resolveHeroArtwork(input: HeroArtworkResolutionInput): HeroArtwork | undefined {
    if (!input.prefersEnrichedBackdrop && input.sectionBackdrop !== undefined) return input.sectionBackdrop;
    if (!input.canLoadEnrichment) return input.sectionBackdrop ?? input.fallback;
    if (input.enrichmentState !== "completed" && input.enrichmentState !== "failed") return undefined;
    return input.enrichedBackdrop ?? input.sectionBackdrop ?? input.fallback;
}

export function cssColor(p: RGB, alpha = 1): string {
    const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
    return `rgba(${byte(p.r)},${byte(p.g)},${byte(p.b)},${alpha})`;
}

/** TVBackdropArtworkLayout: 64% of the width and 70% of the 16:9 height, anchored top-right. */
export function backdropFrame(viewportWidth: number): { left: number; top: number; width: number; height: number } {
    const width = Math.round(viewportWidth * 0.64 * 10) / 10;
    const height = Math.round(viewportWidth * 9 / 16 * 0.7 * 10) / 10;
    return { left: Math.round((viewportWidth - width) * 10) / 10, top: 0, width, height };
}

/** The 24 x 24 palette of an already 64 px decode; undefined when the canvas is tainted. */
function sampleThumb(thumb: CanvasImageSource): Tints | undefined {
    try {
        const edge = document.createElement("canvas");
        edge.width = SAMPLE_EDGE;
        edge.height = SAMPLE_EDGE;
        const context = edge.getContext("2d");
        if (context === null) return undefined;
        context.drawImage(thumb, 0, 0, SAMPLE_EDGE, SAMPLE_EDGE);
        return samplePalette(rgbaPixels(context.getImageData(0, 0, SAMPLE_EDGE, SAMPLE_EDGE).data), SAMPLE_EDGE, SAMPLE_EDGE);
    } catch {
        return undefined;
    }
}

/** Samples a loaded image as Apple does (a 64px decode redrawn at 24 x 24); undefined when the canvas is tainted. */
export function sampleImage(image: HTMLImageElement): Tints | undefined {
    const width = image.naturalWidth, height = image.naturalHeight;
    if (width <= 0 || height <= 0) return undefined;
    try {
        const size = thumbSize(width, height);
        const thumb = document.createElement("canvas");
        thumb.width = size.width;
        thumb.height = size.height;
        thumb.getContext("2d")?.drawImage(image, 0, 0, thumb.width, thumb.height);
        return sampleThumb(thumb);
    } catch {
        // A server that sends no CORS headers for artwork leaves the canvas tainted on some runtimes.
        return undefined;
    }
}

export function sampleThumbhash(encoded: string | undefined): Tints | undefined {
    const decoded = decodeThumbhash(encoded);
    return decoded === undefined ? undefined : samplePalette(rgbaPixels(decoded.rgba), decoded.width, decoded.height);
}

/** A ThumbHash preview drawn at its decoded size; CSS stretches it. */
export function thumbhashCanvas(encoded: string | undefined, className: string): HTMLCanvasElement | undefined {
    const decoded = decodeThumbhash(encoded);
    if (decoded === undefined) return undefined;
    const canvas = el("canvas", className);
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    context.putImageData(new ImageData(new Uint8ClampedArray(decoded.rgba), decoded.width, decoded.height), 0, 0);
    return canvas;
}

/** Details keep TVDetailPageSurface's uniform base; root pages carry the diagonal tint beneath the same accent and shadow. */
export function washBackground(tints: Tints | undefined, detail = false): string {
    if (tints === undefined) {
        if (!detail) return "#000";
        const fallback = { r: 0.04, g: 0.12, b: 0.14 };
        tints = { base: fallback, accent: fallback, shadow: fallback, corners: { topLeading: fallback, topTrailing: fallback, bottomTrailing: fallback, bottomLeading: fallback } };
    }
    // SwiftUI's topTrailing-to-bottomLeading axis is the 1920 x 1080 diagonal: 180deg + atan(1920 / 1080).
    return [
        `radial-gradient(806.4px 453.6px at 0% 100%, ${cssColor(tints.shadow, 0.55)}, ${cssColor(tints.shadow, 0)})`,
        `radial-gradient(576px 324px at 70% 100%, ${cssColor(tints.accent, 0.3)}, ${cssColor(tints.accent, 0)})`,
        detail ? `linear-gradient(${cssColor(tints.base, 0.42)}, ${cssColor(tints.base, 0.42)})` : `linear-gradient(240.64deg, ${cssColor(tints.base)} 0%, ${cssColor(tints.base, 0.5)} 45%, ${cssColor(tints.base, 0.18)} 100%)`,
        "#000",
    ].join(", ");
}

const WASH_WIDTH = 1920;
const WASH_HEIGHT = 1080;
/** `TVHeroAmbientRenderer.pointsPerPixel` (silo-apple 6eea7cf7): the wash is one bitmap at two screen points per pixel. */
const WASH_POINTS_PER_PIXEL = 2;
const PLAIN_WASH_POINTS_PER_PIXEL = 8;
/** `TVRootHeroBackdrop` & `TVHeroAmbientRenderer` framed cover constants (silo-apple 198a3e90). */
const COVER_HEIGHT = 380;
const COVER_TOP_INSET = 170;
const COVER_TRAILING_INSET = 150;
const COVER_CORNER_RADIUS = 14;
const GLOW_POINTS_PER_PIXEL = 4;
const GLOW_SCALE = 1.12;
const GLOW_SIGMA = 36;
const GLOW_OPACITY = 0.55;
const SHADOW_OPACITY = 0.6;
const SHADOW_BLUR = 70;
const SHADOW_OFFSET_Y = 18;

export interface CoverFrameRect {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly radius: number;
}

/** Where a framed cover sits on the 1920x1080 canvas (TVRootHeroBackdrop.coverFrame). */
export function coverFrame(aspect: CoverAspect, rtl: boolean): CoverFrameRect {
    const width = aspect === "square" ? COVER_HEIGHT : COVER_HEIGHT * 2 / 3;
    const left = rtl ? COVER_TRAILING_INSET : WASH_WIDTH - COVER_TRAILING_INSET - width;
    return { left, top: COVER_TOP_INSET, width, height: COVER_HEIGHT, radius: COVER_CORNER_RADIUS };
}

export interface CoverWash {
    readonly aspect: CoverAspect;
    readonly rtl: boolean;
    readonly source: HTMLCanvasElement | HTMLImageElement | undefined;
}

export interface WashOptions {
    readonly includesTopTrailing?: boolean | undefined;
    readonly cover?: CoverWash | undefined;
}

function roundedRectPath(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
    context.beginPath();
    context.moveTo(x + radius, y);
    context.arcTo(x + width, y, x + width, y + height, radius);
    context.arcTo(x + width, y + height, x, y + height, radius);
    context.arcTo(x, y + height, x, y, radius);
    context.arcTo(x, y, x + width, y, radius);
    context.closePath();
}

/** At most 4 entries: 2 cover aspects x 2 text directions at the one wash size. */
const COVER_SHADOWS = new Map<string, HTMLCanvasElement>();

function drawCoverEffects(context: CanvasRenderingContext2D, width: number, height: number, cover: CoverWash): void {
    const frame = coverFrame(cover.aspect, cover.rtl);
    const source = cover.source;
    if (source !== undefined && (!(source instanceof HTMLImageElement) || (source.complete && source.naturalWidth > 0))) {
        const glowCanvas = document.createElement("canvas");
        glowCanvas.width = Math.round(WASH_WIDTH / GLOW_POINTS_PER_PIXEL);
        glowCanvas.height = Math.round(WASH_HEIGHT / GLOW_POINTS_PER_PIXEL);
        const glow = glowCanvas.getContext("2d");
        if (glow !== null) {
            const scale = 1 / GLOW_POINTS_PER_PIXEL;
            const innerW = frame.width * GLOW_SCALE;
            const innerH = frame.height * GLOW_SCALE;
            const innerX = frame.left - (innerW - frame.width) / 2;
            const innerY = frame.top - (innerH - frame.height) / 2;
            glow.filter = `blur(${GLOW_SIGMA * scale}px)`;
            try {
                glow.drawImage(source, innerX * scale, innerY * scale, innerW * scale, innerH * scale);
                context.save();
                try {
                    context.globalAlpha = GLOW_OPACITY;
                    context.drawImage(glowCanvas, 0, 0, WASH_WIDTH, WASH_HEIGHT);
                } finally {
                    context.restore();
                }
            } catch {
                // Cross-origin or broken cover images without CORS fall back cleanly to the wash and shadow.
            }
        }
    }

    // The shadow depends only on the frame and the bitmap size, and blurring it is most of a wash draw on the TV.
    const shadowKey = `${cover.aspect}|${cover.rtl}|${width}|${height}`;
    const cachedShadow = COVER_SHADOWS.get(shadowKey);
    if (cachedShadow !== undefined) { context.drawImage(cachedShadow, 0, 0, WASH_WIDTH, WASH_HEIGHT); return; }
    const shadowCanvas = document.createElement("canvas");
    shadowCanvas.width = width;
    shadowCanvas.height = height;
    const shadow = shadowCanvas.getContext("2d");
    if (shadow !== null) {
        const scale = 1 / WASH_POINTS_PER_PIXEL;
        const sx = frame.left * scale, sy = frame.top * scale, sw = frame.width * scale, sh = frame.height * scale, sr = frame.radius * scale;
        shadow.save();
        shadow.shadowColor = `rgba(0,0,0,${SHADOW_OPACITY})`;
        shadow.shadowBlur = SHADOW_BLUR * scale;
        shadow.shadowOffsetY = SHADOW_OFFSET_Y * scale;
        shadow.fillStyle = "#000";
        roundedRectPath(shadow, sx, sy, sw, sh, sr);
        shadow.fill();
        shadow.restore();
        shadow.save();
        shadow.globalCompositeOperation = "destination-out";
        roundedRectPath(shadow, sx, sy, sw, sh, sr);
        shadow.fill();
        shadow.restore();
        COVER_SHADOWS.set(shadowKey, shadowCanvas);
        context.drawImage(shadowCanvas, 0, 0, WASH_WIDTH, WASH_HEIGHT);
    }
}
/**
 * `SiloTheme.Skyline.marqueeWashCrossfadeDuration` (silo-apple 648091a7): a new wash blends in over the old one for 0.7 s, longer than
 * the art's 0.24 s swap, so a change of focus drifts the page colours.
 */
const WASH_CROSSFADE_MILLISECONDS = 700;
/** `TVBackdropCornerWash.reach`: how far each corner's colour reaches before it is fully faded, as a fraction of the screen's width and height. */
const WASH_REACH = 4 / 3;

/** One coordinate of the cubic Bezier from (0, 0) to (1, 1) with control values `p1` and `p2`, at curve parameter `t`. */
const bezier = (p1: number, p2: number, t: number): number => 3 * (1 - t) * (1 - t) * t * p1 + 3 * (1 - t) * t * t * p2 + t * t * t;

/** CSS `ease-in-out`, `cubic-bezier(0.42, 0, 0.58, 1)`: the opacity a fade has reached once `progress` (0 to 1) of its time has passed. */
function easeInOut(progress: number): number {
    const x = Math.min(1, Math.max(0, progress));
    // x(t) rises with t, so bisection finds the parameter for this time; 20 halvings are exact to a millionth.
    let low = 0, high = 1;
    for (let step = 0; step < 20; step++) {
        const middle = (low + high) / 2;
        if (bezier(0.42, 0.58, middle) < x) low = middle; else high = middle;
    }
    return bezier(0, 1, (low + high) / 2);
}

/**
 * The root wash as one small bitmap, with the layers and geometry of `TVHeroAmbientRenderer.render` (silo-apple c5453eae): black, then each
 * corner's colour fading from full strength to nothing across an ellipse of `WASH_REACH` times the screen, drawn bottom-trailing, bottom-leading,
 * top-trailing and top-leading last, which is the darkest and sits behind the marquee's title. The compositor stretches it, so a new tint costs
 * one small canvas draw instead of a software raster of 1920 x 1080 gradients on the TV (#515); four ellipses replace the earlier base, accent
 * and shadow layers, so the draw does not grow.
 */
function drawWash(canvas: HTMLCanvasElement, tints: Tints | undefined, options?: WashOptions): void {
    // Fork: without a cover's shadow and glow the wash is nothing but wide ramps, which stretch from a small bitmap with the same result.
    const pointsPerPixel = options?.cover === undefined ? PLAIN_WASH_POINTS_PER_PIXEL : WASH_POINTS_PER_PIXEL;
    canvas.width = WASH_WIDTH / pointsPerPixel;
    canvas.height = WASH_HEIGHT / pointsPerPixel;
    const context = canvas.getContext("2d");
    if (context === null) { canvas.style.background = "#000"; return; }
    context.scale(1 / pointsPerPixel, 1 / pointsPerPixel);
    context.fillStyle = "#000";
    context.fillRect(0, 0, WASH_WIDTH, WASH_HEIGHT);
    if (tints !== undefined) {
        const ellipse = (color: RGB, centerX: number, centerY: number): void => {
            context.save();
            context.translate(centerX * WASH_WIDTH, centerY * WASH_HEIGHT);
            context.scale(WASH_REACH * WASH_WIDTH, WASH_REACH * WASH_HEIGHT);
            const fade = context.createRadialGradient(0, 0, 0, 0, 0, 1);
            fade.addColorStop(0, cssColor(color, 1));
            fade.addColorStop(1, cssColor(color, 0));
            context.fillStyle = fade;
            context.fillRect(-1, -1, 2, 2);
            context.restore();
        };
        ellipse(tints.corners.bottomTrailing, 1, 1);
        ellipse(tints.corners.bottomLeading, 0, 1);
        if (options?.includesTopTrailing ?? true) ellipse(tints.corners.topTrailing, 1, 0);
        ellipse(tints.corners.topLeading, 0, 0);
    }
    if (options?.cover !== undefined) drawCoverEffects(context, canvas.width, canvas.height, options.cover);
}

function washBitmap(tints: Tints | undefined, options?: WashOptions): HTMLCanvasElement {
    const canvas = el("canvas", "skyline-wash-bitmap");
    canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%";
    drawWash(canvas, tints, options);
    return canvas;
}

/** Fork: how often a colour drift redraws its small bitmap. */
const WASH_STEP_MILLISECONDS = 33;

/**
 * The one tint wash a root page keeps while its backdrops come and go (`TVHeroAmbientWash`). Fork: it is always one bitmap. Upstream faded a
 * second full-screen bitmap in over the first for 0.7 s after every move, and blending the two was the largest cost left per frame. Here the
 * two are blended into the small bitmap itself on the same curve, so the screen only ever stretches one opaque layer.
 */
export class HeroWash {
    readonly element = el("div", "skyline-wash");
    private readonly clock: Clock;
    private cancel = (): void => undefined;
    private shown: HTMLCanvasElement | undefined;
    /** The wash being faded to, and what it was drawn from, so a repeat of the same tint and cover is not drawn again. */
    private target: { readonly canvas: HTMLCanvasElement; readonly tints: Tints | undefined; readonly source: unknown } | undefined;
    /** The page as it was when the fade began, while one runs. */
    private from: HTMLCanvasElement | undefined;
    private fadeStart = 0;
    /** Where the blend is drawn when the page can be handed finished bitmaps; undefined means it is drawn on the page's canvas. */
    private readonly buffer = typeof OffscreenCanvas === "function" && "transferToImageBitmap" in OffscreenCanvas.prototype ? new OffscreenCanvas(1, 1) : undefined;
    /** The page's canvas as a bitmap receiver. */
    private receiver: ImageBitmapRenderingContext | undefined;

    constructor(clock: Clock) {
        this.clock = clock;
        this.element.setAttribute("aria-hidden", "true");
    }

    clear(): void {
        this.cancel();
        this.target = undefined;
        this.from = undefined;
        this.shown = undefined;
        this.receiver = undefined;
        this.element.replaceChildren();
    }

    show(tints: Tints | undefined, fade: boolean, options?: WashOptions): void {
        this.cancel();
        const shown = this.shown;
        let from: HTMLCanvasElement | undefined;
        if (fade && shown !== undefined) {
            // A fade still under way carries on from the colours it has reached.
            from = document.createElement("canvas");
            from.width = shown.width;
            from.height = shown.height;
            from.getContext("2d")?.drawImage(shown, 0, 0);
        }
        this.from = from;
        this.target = { canvas: washBitmap(tints, options), tints, source: options?.cover?.source };
        this.fadeStart = this.clock.now();
        this.step();
    }

    /** Redraws the wash with the tint sampled from its image, in place, so a fade under way carries on. */
    update(tints: Tints | undefined, options?: WashOptions): void {
        const target = this.target;
        if (target === undefined) { this.show(tints, false, options); return; }
        const source = options?.cover?.source;
        if (target.tints === tints && target.source === source) return;
        drawWash(target.canvas, tints, options);
        this.target = { canvas: target.canvas, tints, source };
        this.paint();
    }

    private step(): void {
        this.cancel();
        this.cancel = () => undefined;
        const left = WASH_CROSSFADE_MILLISECONDS - (this.clock.now() - this.fadeStart);
        if (left <= 0) this.from = undefined;
        this.paint();
        if (this.from !== undefined) this.cancel = this.clock.schedule(() => this.step(), Math.min(WASH_STEP_MILLISECONDS, left));
    }

    /**
     * Fork: each step is drawn off the page and handed over as a finished bitmap (`bitmaprenderer`), which the compositor stretches itself. A
     * 2D canvas this small is painted as page content, so every step rasterised the whole 1920 x 1080 page again while the rows were moving.
     */
    private paint(): void {
        const target = this.target;
        if (target === undefined) return;
        const { width, height } = target.canvas;
        let shown = this.shown;
        if (shown === undefined) {
            shown = el("canvas", "skyline-wash-bitmap");
            shown.style.cssText = target.canvas.style.cssText;
            this.shown = shown;
            this.receiver = this.buffer === undefined ? undefined : shown.getContext("bitmaprenderer") ?? undefined;
            this.element.replaceChildren(shown);
        }
        // The canvas on the page says its size too: a new fade starts from a copy of it.
        if (shown.width !== width || shown.height !== height) { shown.width = width; shown.height = height; }
        const buffer = this.receiver === undefined ? shown : this.buffer ?? shown;
        if (buffer.width !== width || buffer.height !== height) { buffer.width = width; buffer.height = height; }
        const context = buffer.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
        if (context === null) { shown.style.background = "#000"; return; }
        if (this.from !== undefined) {
            context.drawImage(this.from, 0, 0, width, height);
            context.globalAlpha = easeInOut((this.clock.now() - this.fadeStart) / WASH_CROSSFADE_MILLISECONDS);
        }
        context.drawImage(target.canvas, 0, 0);
        context.globalAlpha = 1;
        if (this.receiver !== undefined && this.buffer !== undefined) this.receiver.transferFromImageBitmap(this.buffer.transferToImageBitmap());
    }
}

/** Where a shared wash takes one backdrop's tint: first the cached or ThumbHash tint, then the one sampled from the image. */
export type WashSink = (tints: Tints | undefined, sampled: boolean, options?: WashOptions) => void;

/** The artwork frame's box (browse.css `.skyline-art-frame`): its bitmaps keep this shape. */
const ART_FRAME_WIDTH = 1228.8;
const ART_FRAME_HEIGHT = 756;
const PLACEHOLDER_WIDTH = 512;

/** `layer` under the art's own fade (`TVBackdropArtworkFadeMask`, browse.css): opaque to 32% from the artwork's edge, then clear. */
function fadedLayer(width: number, height: number, rtl: boolean, draw: (context: CanvasRenderingContext2D) => void): HTMLCanvasElement | undefined {
    const layer = document.createElement("canvas");
    layer.width = width;
    layer.height = height;
    const context = layer.getContext("2d");
    if (context === null) return undefined;
    draw(context);
    fadeTowardText(context, width, height, rtl);
    return layer;
}

/**
 * Home's frame placeholder (AsyncImageView's `.surface`): the #0E0F12 backing and the ThumbHash, each under the art's fade
 * and one over the other, drawn once into one bitmap. The stylesheet draws them as two masked layers, and every masked layer
 * is a full-layer draw on the TV for each swap (#310); the pixels are the same. A ThumbHash fills the frame as `object-fit:
 * cover` did. Undefined where no 2D canvas can be made, so the frame keeps the stylesheet's layers.
 */
export function heroPlaceholder(encoded: string | undefined, rtl: boolean, prepared = false): HTMLCanvasElement | undefined {
    const width = PLACEHOLDER_WIDTH;
    const height = Math.round(width * ART_FRAME_HEIGHT / ART_FRAME_WIDTH);
    const canvas = el("canvas", "hero-art-bitmap");
    canvas.width = width;
    canvas.height = height;
    canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;z-index:-1";
    canvas.setAttribute("aria-hidden", "true");
    const context = canvas.getContext("2d");
    if (context === null) return undefined;
    const backing = fadedLayer(width, height, rtl, layer => { layer.fillStyle = "#0e0f12"; layer.fillRect(0, 0, width, height); });
    if (backing !== undefined) context.drawImage(backing, 0, 0);
    // Fork: beside worker-prepared art the frame has no CSS mask, so its fade toward the rows is baked in too.
    const finish = (): HTMLCanvasElement => { if (prepared) fadeTowardRows(context, width, height); return canvas; };
    const decoded = decodeThumbhash(encoded);
    if (decoded === undefined) return finish();
    const source = document.createElement("canvas");
    source.width = decoded.width;
    source.height = decoded.height;
    source.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(decoded.rgba), decoded.width, decoded.height), 0, 0);
    const scale = Math.max(width / decoded.width, height / decoded.height);
    const preview = fadedLayer(width, height, rtl, layer => layer.drawImage(source, (width - decoded.width * scale) / 2, (height - decoded.height * scale) / 2, decoded.width * scale, decoded.height * scale));
    if (preview !== undefined) context.drawImage(preview, 0, 0);
    return finish();
}

function attachTintSampling(image: HTMLImageElement, url: string, cache: Map<string, Tints>, apply: (tints: Tints) => void): void {
    const commit = (tints: Tints | undefined): void => {
        if (tints === undefined) return;
        cache.set(url, tints);
        apply(tints);
    };
    const sampleOnMainThread = (): void => {
        const local = sampleImage(image);
        if (local !== undefined) { commit(local); return; }
        // Keep the visible image credential-free and usable when the server refuses CORS sampling.
        const sample = new Image();
        sample.crossOrigin = "anonymous";
        sample.referrerPolicy = "no-referrer";
        sample.addEventListener("load", () => commit(sampleImage(sample)));
        sample.src = url;
    };
    image.addEventListener("load", () => {
        const cached = cache.get(url);
        if (cached !== undefined) { apply(cached); return; }
        if (!canReadArtwork()) { sampleOnMainThread(); return; }
        // Drawing the full-size image decoded a 1920 px backdrop on the main thread (about 110 ms on a Q60C, Tizen 9),
        // so the 64 px sample is decoded off the main thread from the bytes read again.
        void artworkBitmap(url, thumbSize(image.naturalWidth, image.naturalHeight)).then(thumb => {
            if (!image.isConnected) { thumb?.close(); return; }
            if (thumb === undefined) { sampleOnMainThread(); return; }
            try { commit(sampleThumb(thumb)); } finally { thumb.close(); }
        });
    });
}

function appendMissingMark(frame: HTMLElement): void {
    const missing = el("div", "hero-art-missing");
    missing.appendChild(artworkMark("film", "hero-art-glyph"));
    frame.appendChild(missing);
}

/**
 * A framed cover standing in for a missing backdrop (TVRootHeroBackdrop.coverImage in silo-apple 198a3e90).
 */
export function heroCover(url: string, thumbhash: string | undefined, aspect: CoverAspect, cache: Map<string, Tints>, sink: WashSink): HTMLElement {
    const root = el("div", "skyline-hero-cover");
    const frame = el("div", "skyline-cover-frame");
    frame.dataset.aspect = aspect;
    const rtl = documentIsRightToLeft();
    const initialTints = cache.get(url) ?? sampleThumbhash(thumbhash);
    const preview = thumbhashCanvas(thumbhash, "skyline-cover-thumbhash");
    if (preview !== undefined) frame.appendChild(preview);
    let latestTints = initialTints;
    let glowSource: HTMLCanvasElement | HTMLImageElement | undefined = preview;
    const notify = (tints: Tints | undefined, sampled: boolean): void => {
        latestTints = tints ?? latestTints;
        sink(latestTints, sampled, { includesTopTrailing: true, cover: { aspect, rtl, source: glowSource } });
    };
    const image = el("img", "skyline-cover-image");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("load", () => {
        glowSource = image;
        notify(cache.get(url) ?? latestTints, true);
    });
    attachTintSampling(image, url, cache, tints => {
        glowSource = image;
        notify(tints, true);
    });
    frame.dataset.art = "loading";
    onDecoded(image, () => { frame.dataset.art = "loaded"; });
    image.addEventListener("error", () => {
        frame.dataset.art = "failed";
        image.remove();
        appendMissingMark(frame);
    });
    image.src = url;
    if (image.complete && image.naturalWidth > 0) {
        frame.dataset.art = "cached";
        glowSource = image;
    }
    notify(initialTints, false);
    frame.appendChild(image);
    root.appendChild(frame);
    return root;
}

/**
 * Fork: Home's art drawn by the worker. The page only swaps in a finished bitmap: no decode, colour sampling or CSS mask here.
 * The `<img>` stays unloaded and hidden, and takes over when the worker cannot read the art.
 */
function prepareInFrame(frame: HTMLElement, image: HTMLImageElement, url: string, thumbhash: string | undefined, cache: Map<string, Tints>, paint: (tints: Tints) => void): void {
    const rtl = documentIsRightToLeft();
    frame.classList.add("hero-art-surface", "hero-art-baked", "hero-art-prepared");
    frame.dataset.art = "loading";
    const place = (prepared: boolean): HTMLCanvasElement | undefined => {
        const baked = heroPlaceholder(thumbhash, rtl, prepared);
        if (baked !== undefined) frame.prepend(baked);
        return baked;
    };
    const placeholder = place(true);
    // Not begun while the rows slide: moving on quickly then reads no backdrop that nobody sees.
    rowsStill().then(() => frame.isConnected ? prepareHeroArt(url, { width: Math.ceil(ART_FRAME_WIDTH), height: ART_FRAME_HEIGHT, rtl }, () => frame.isConnected) : "stale").then(art => {
        if (art === "stale") return;
        if (art === undefined) {
            frame.classList.remove("hero-art-prepared");
            placeholder?.remove();
            place(false);
            onDecoded(image, () => { frame.dataset.art = "loaded"; });
            image.addEventListener("error", () => { frame.dataset.art = "failed"; image.remove(); appendMissingMark(frame); });
            attachTintSampling(image, url, cache, paint);
            image.src = url;
            return;
        }
        const canvas = el("canvas", "skyline-backdrop");
        canvas.width = art.bitmap.width;
        canvas.height = art.bitmap.height;
        canvas.setAttribute("aria-hidden", "true");
        canvas.getContext("bitmaprenderer")?.transferFromImageBitmap(art.bitmap);
        frame.appendChild(canvas);
        // The first style of the new canvas is opacity 0; without this read its fade would be skipped.
        void getComputedStyle(canvas).opacity;
        frame.dataset.art = "loaded";
        if (art.tints !== undefined) { cache.set(url, art.tints); paint(art.tints); }
    });
}

/**
 * The backdrop for one marquee selection: the tint wash, the masked art block and the top scrim. Tints
 * already sampled for the URL apply at once; otherwise they follow the image's load.
 * `surface` is AsyncImageView's .surface placeholder (Details): the ThumbHash, else #0E0F12, while loading;
 * that surface with a film mark at .3 after a failure; and a 0.12 s fade-in unless the image was cached.
 */
export function heroBackdrop(url: string, thumbhash: string | undefined, cache: Map<string, Tints>, detail = false, surface = false, sink?: WashSink): HTMLElement {
    const root = el("div", "skyline-hero-backdrop");
    const wash = el("div", "skyline-tint-wash");
    const washOptions: WashOptions | undefined = sink === undefined ? undefined : { includesTopTrailing: false };
    const paint = (tints: Tints | undefined, sampled = false): void => {
        if (sink === undefined) wash.style.background = washBackground(tints, detail);
        else sink(tints, sampled, washOptions);
    };
    paint(cache.get(url) ?? sampleThumbhash(thumbhash));
    if (sink === undefined) root.appendChild(wash);
    if (url === "") return root;
    const frame = el("div", "skyline-art-frame");
    const image = el("img", "skyline-backdrop");
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    if (surface && sink !== undefined && heroArtAvailable()) {
        frame.appendChild(image);
        root.appendChild(frame);
        prepareInFrame(frame, image, url, thumbhash, cache, tints => paint(tints, true));
        return root;
    }
    attachTintSampling(image, url, cache, tints => paint(tints, true));
    if (surface) {
        frame.classList.add("hero-art-surface");
        if (sink === undefined) {
            const preview = thumbhashCanvas(thumbhash, "hero-art-thumbhash");
            if (preview !== undefined) frame.appendChild(preview);
        } else {
            // Home: the backing and the ThumbHash are one bitmap, so a swap draws one masked layer fewer.
            const baked = heroPlaceholder(thumbhash, documentIsRightToLeft());
            if (baked !== undefined) {
                frame.classList.add("hero-art-baked");
                frame.appendChild(baked);
            } else {
                const preview = thumbhashCanvas(thumbhash, "hero-art-thumbhash");
                if (preview !== undefined) frame.appendChild(preview);
            }
        }
        frame.dataset.art = "loading";
        onDecoded(image, () => { frame.dataset.art = "loaded"; });
        image.addEventListener("error", () => { frame.dataset.art = "failed"; image.remove(); appendMissingMark(frame); });
    } else image.addEventListener("error", () => { image.remove(); frame.remove(); root.querySelector(".skyline-top-scrim")?.remove(); });
    image.src = url;
    // A decoded image paints at once, as AsyncImageView's cached path does.
    if (surface && image.complete && image.naturalWidth > 0) frame.dataset.art = "cached";
    frame.appendChild(image);
    root.appendChild(frame);
    if (!detail && sink === undefined) root.appendChild(el("div", "skyline-top-scrim"));
    return root;
}
