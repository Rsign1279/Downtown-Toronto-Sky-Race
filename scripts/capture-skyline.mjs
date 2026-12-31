import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = "/opt/cursor/artifacts";
const REF = "/cursor/stores/bot/toronto-reference";
mkdirSync(OUT, { recursive: true });

const frames = [
  ["harbour-panorama", "1_00m30s_waterfront-panorama.jpg"],
  ["aerial-core-lake", "1_01m20s_aerial-core-toward-lake.jpg"],
  ["high-aerial-wide", "1_02m18s_high-aerial-wide.jpg"],
  ["east-cluster", "1_08m50s_waterfront-east-cluster.jpg"],
  ["full-silhouette", "1_09m30s_full-skyline-silhouette.jpg"],
  ["cn-rogers", "2_08m32s_cn-tower-rogers-centre.jpg"],
  ["rogers-dome", "2_07m21s_rogers-centre-and-towers.jpg"],
  ["supertall-construction", "2_01m54s_supertall-under-construction.jpg"],
  ["financial-wall", "2_02m06s_financial-district-towers.jpg"],
  ["queens-park", "2_06m05s_queens-park-campus.jpg"],
  ["rom-crystal", "2_05m00s_angular-museum-roof.jpg"],
  ["crane-steel", "2_06m30s_construction-crane-closeup.jpg"],
  ["balcony-diagrid", "3_08m21s_balcony-and-diagrid-facade.jpg"],
  ["waterfront-condos", "3_09m20s_waterfront-condo-facades.jpg"],
  ["rooftop-detail", "3_05m20s_rooftop-mechanical-closeup.jpg"],
];

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://127.0.0.1:4173/");
await page.waitForFunction(() => window.__RACE_TEST__?.ready === true);
await page.evaluate(() => {
  window.__fx?.skyline?.setFlyover?.(false);
  window.__RACE_TEST__.start("free-roam");
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  document.getElementById("hud")?.style.setProperty("display", "none");
  document.getElementById("skyline-fx-panel")?.style.setProperty("display", "none");
});

const costs = [];
for (const [id, file] of frames) {
  await page.evaluate((viewpoint) => {
    const fx = window.__fx.skyline;
    fx.setViewpoint(viewpoint);
    const view = window.__RACE_TEST__;
    if (viewpoint === "full-silhouette") view.setTimeOfDay("dusk");
    else view.setTimeOfDay("day");
  }, id);
  await page.waitForTimeout(400);
  const gamePath = join(OUT, `skyline-${id}-game.png`);
  await page.screenshot({ path: gamePath });
  const stats = await page.evaluate(() => window.__RACE_TEST__.renderStats());
  costs.push({ id, ...stats });
  const refPath = join(REF, file);
  try {
    const refB64 = readFileSync(refPath).toString("base64");
    const gameB64 = readFileSync(gamePath).toString("base64");
    const html = `<!doctype html><html><body style="margin:0;background:#111;display:flex;gap:8px;align-items:flex-start">
      <img src="data:image/jpeg;base64,${refB64}" style="width:50%;height:auto"/>
      <img src="data:image/png;base64,${gameB64}" style="width:50%;height:auto"/>
    </body></html>`;
    const compare = await browser.newPage({ viewport: { width: 1600, height: 520 } });
    await compare.setContent(html, { waitUntil: "load" });
    await compare.waitForTimeout(200);
    await compare.screenshot({ path: join(OUT, `skyline-${id}-compare.png`) });
    await compare.close();
  } catch {
    // Reference frames stay out of the repo; skip compare if missing.
  }
}

await page.evaluate(() => {
  window.__fx.skyline.setViewpoint(null);
});
await page.waitForTimeout(800);
await page.screenshot({ path: join(OUT, "skyline-chase-free-roam.png") });
await page.evaluate(() => window.__RACE_TEST__.setCamera("chase"));
await page.waitForTimeout(300);
await page.screenshot({ path: join(OUT, "skyline-chase-camera.png") });

writeFileSync(join(OUT, "skyline-costs.json"), JSON.stringify(costs, null, 2));
await browser.close();
console.log(JSON.stringify(costs, null, 2));
