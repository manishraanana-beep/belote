import { test, expect } from "@playwright/test";

const shots = "test-results/screens/";
const admin = (page, body) =>
  page.evaluate(async (body) => (await fetch("/api/admin", { method: "POST", headers: { Authorization: "Bearer cle-e2e", "Content-Type": "application/json" }, body: JSON.stringify(body) })).status, body);

test("boutique : rayons, collection, aucun achat en jetons, pas de défilement horizontal", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 414, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => sessionStorage.setItem("discover", "1"));
  await page.goto("/");
  const email = `shop${Date.now()}@exemple.fr`;
  expect(await page.evaluate(async (email) => (await fetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "motdepasse" }) })).ok, email)).toBe(true);
  await page.reload();
  await page.locator('.tabbar [data-page="boutique"]').click();
  await expect(page.locator(".boutique-category").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${shots}boutique.png` });
  // Achat d'un objet en jetons : refusé par le serveur.
  const r = await page.evaluate(() => new Promise((ok) => {
    const ws = new WebSocket(location.origin.replace("http", "ws") + "/ws");
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id === "x1") ok(m.type); else if (m.type === "state") ws.send(JSON.stringify({ id: "x1", type: "shopBuy", data: { id: "felt-paris" } })); };
  }));
  expect(r).toBe("error");
  await page.locator('[data-action="shopFilter"][data-f="owned"]').first().click();
  await expect(page.locator(".page-boutique")).toBeVisible();
});
