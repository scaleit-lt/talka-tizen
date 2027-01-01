// Draws app/icon.png and the two marks in app/img from the Santaka logo. Run: node assets/brand/render.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const here = new URL(".", import.meta.url);
const mark = '<g fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9C14 25 32 24 32 36M50 9C50 25 32 24 32 36" stroke="#3fae6e"/><path d="M32 9V52M22 43L32 53L42 43" stroke="#3d7bfa"/></g>';
const word = readFileSync(new URL("talka-word.txt", here), "utf8").trim();
// The mark over the name, on the brand book's forest green. 512 px: the TV scales it down to its own tile.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="f" x1="0" y1="0" x2=".55" y2="1"><stop offset="0" stop-color="#14422f"/><stop offset="1" stop-color="#0b261b"/></linearGradient></defs><rect width="512" height="512" fill="url(#f)"/><g transform="translate(120.32 54.56) scale(4.24)">${mark}</g><path fill="#fff" transform="translate(84.4947 440.6431) scale(0.1394)" d="${word}"/></svg>`;
const shapes = [
    ["app/icon.png", 512, 512, icon],
    ["app/img/auger-mark.png", 100, 112, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="7 5 50 52">${mark}</svg>`],
    ["app/img/auger-wordmark.png", 764, 312, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="120 -1132 3620 1478"><g transform="translate(0 -912) scale(17.9688)">${mark}</g><g transform="translate(1230 0)"><path fill="#ffffff" d="${word}"/></g></svg>`],
];
const browser = await chromium.launch();
for (const [path, width, height, svg] of shapes) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(`<style>*{margin:0}svg{display:block;width:${width}px;height:${height}px}</style>${svg}`);
    console.log(path, await page.evaluate(() => { const box = [...document.querySelectorAll("path")].map(p => p.getBoundingClientRect()); return [Math.min(...box.map(b => b.left)), Math.min(...box.map(b => b.top)), Math.max(...box.map(b => b.right)), Math.max(...box.map(b => b.bottom))].map(Math.round).join(" "); }));
    await page.screenshot({ path: new URL(`../../${path}`, here).pathname, omitBackground: true });
}
await browser.close();
