// Fork: the two fades of TVBackdropArtworkFadeMask, drawn into a bitmap instead of applied as CSS masks. The stops match
// `.skyline-art-frame` and `.skyline-backdrop` in browse.css.

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const ROW_FADE: readonly (readonly [number, number])[] = [[0, 1], [0.38, 1], [0.52, 0.88], [0.68, 0.58], [0.81, 0.24], [0.9, 0], [1, 0]];

function keep(context: Context, width: number, height: number, ramp: CanvasGradient): void {
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "destination-in";
    context.fillStyle = ramp;
    context.fillRect(0, 0, width, height);
    context.restore();
}

/** Opaque to 32% from the artwork's outer edge, then clear toward the text. */
export function fadeTowardText(context: Context, width: number, height: number, rtl: boolean): void {
    const ramp = context.createLinearGradient(rtl ? 0 : width, 0, rtl ? width : 0, 0);
    ramp.addColorStop(0, "#000");
    ramp.addColorStop(0.32, "#000");
    ramp.addColorStop(1, "rgba(0,0,0,0)");
    keep(context, width, height, ramp);
}

/** Opaque at the top, clear before the rows. */
export function fadeTowardRows(context: Context, width: number, height: number): void {
    const ramp = context.createLinearGradient(0, 0, 0, height);
    for (const [stop, alpha] of ROW_FADE) ramp.addColorStop(stop, `rgba(0,0,0,${alpha})`);
    keep(context, width, height, ramp);
}
