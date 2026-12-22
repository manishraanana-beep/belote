import { test, expect } from "@playwright/test";

const shots = "test-results/screens/";
test.setTimeout(240000);

async function spy(page) {
  await page.addInitScript(() => {
    sessionStorage.setItem("discover", "1");
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args) {
        super(...args);
        window.__ws = this;
        this.addEventListener("message", (event) => {
          const msg = JSON.parse(event.data);
          if (msg.type === "state") window.__beloteState = msg;
          // Messages partiels (table / player / lobby) fusionnés comme le fait l'application.
          else if (window.__beloteState && msg.type === "table") Object.assign(window.__beloteState, { table: msg.table, online: msg.online });
          else if (window.__beloteState && msg.type === "player") window.__beloteState.player = msg.player;
          else if (window.__beloteState && msg.type === "lobby") Object.assign(window.__beloteState, { ...msg, type: "state" });
        });
      }
    };
  });
}
const st = (page) => page.evaluate(() => window.__beloteState);
const send = (page, type, data = {}) =>
  page.evaluate(([type, data]) => window.__ws.send(JSON.stringify({ id: crypto.randomUUID(), type, data })), [type, data]);
async function register(page, email) {
  await page.goto("/");
  await expect(page.locator(".page-welcome")).toBeVisible();
  const ok = await page.evaluate(async (email) => (await fetch("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "motdepasse" }) })).ok, email);
  expect(ok).toBe(true);
  await page.reload();
  await expect(page.locator(".page-home")).toBeVisible();
}
async function noScroll(page) {
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test("social sans jetons : amis, invitation, table gratuite, réactions, résultat, revanche", async ({ browser }) => {
  const mk = async (viewport, mobile = false) => {
    const page = await (await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile })).newPage();
    await spy(page);
    return page;
  };
  const A = await mk({ width: 1280, height: 800 });
  const B = await mk({ width: 390, height: 844 }, true);
  const C = await mk({ width: 1280, height: 800 });
  const D = await mk({ width: 1280, height: 800 });
  const n = Date.now();
  for (const [i, p] of [A, B, C, D].entries()) await register(p, `joueur${i}-${n}@exemple.fr`);
  for (const [p, name] of [[A, "Alice"], [B, "Bruno"], [C, "Chloé"], [D, "Driss"]]) await send(p, "profile", { name });

  // Amis : demande puis acceptation.
  const bId = (await st(B)).player.id;
  await send(A, "friendRequest", { id: bId });
  await B.waitForTimeout(400);
  const aId = (await st(A)).player.id;
  await send(B, "friendAccept", { id: aId });

  // Table sans mise : une table avec mise est refusée.
  await send(A, "create", { name: "Table des amis", vip: false, stake: 200, rules: { target: 100 } });
  await A.waitForTimeout(300);
  expect((await st(A)).table).toBeFalsy();
  await send(A, "create", { name: "Table des amis", vip: false, stake: 0, rules: { target: 100 } });
  await expect.poll(async () => (await st(A)).table?.name).toBe("Table des amis");
  const tableId = (await st(A)).table.id;
  for (const p of [B, C, D]) {
    await send(p, "join", { tableId });
    await expect.poll(async () => (await st(p)).table?.id).toBe(tableId);
  }
  await send(A, "start");
  await expect(A.locator(".hand .hcard")).toHaveCount(8);
  await noScroll(B);
  await B.screenshot({ path: `${shots}table-amis-telephone.png` });

  // La partie se joue jusqu'au bout.
  const pages = [A, B, C, D];
  for (let guard = 0; guard < 1500; guard++) {
    const s = await st(A);
    const g = s.table.game;
    if (g.phase === "finished") break;
    if (g.phase === "summary") await send(A, "next");
    else if (g.phase === "bidding" || g.phase === "playing") {
      const who = s.table.seats[g.turn].id;
      for (const p of pages) {
        const ps = await st(p);
        if (ps.player.id !== who || ps.table.game.version !== g.version) continue;
        const pg = ps.table.game;
        const action = pg.phase === "bidding" ? (pg.contract ? { type: "pass" } : { type: "bid", amount: 80, suit: "H" }) : pg.legal.length ? { type: "play", card: pg.legal[0] } : null;
        if (action) await send(p, "action", { version: pg.version, action });
      }
    }
    await A.waitForTimeout(40);
  }
  await expect.poll(async () => (await st(A)).table.game.phase, { timeout: 20000 }).toBe("finished");
  await A.waitForTimeout(800);
  await A.screenshot({ path: `${shots}resultat-sans-jetons.png` });
  for (const p of pages) expect((await st(p)).player.wallet?.reserved ?? 0).toBe(0);
  // Revanche : lancement quand les quatre ont accepté, toujours sans jetons.
  for (const p of pages) await send(p, "rematchVote", { accept: true });
  await expect(A.locator(".hand .hcard")).toHaveCount(8);
  expect((await st(A)).table.money ?? null).toBeFalsy();
});
