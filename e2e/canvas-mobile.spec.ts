import { expect, test, type Page } from "@playwright/test";

import { createProject, openCanvasMenuButton } from "./helpers";

// Celular: toque habilitado para os gestos da câmera e dos cards.
test.use({
  hasTouch: true,
  viewport: { width: 390, height: 844 },
});

interface Pt {
  x: number;
  y: number;
  id: number;
}

type CDP = Awaited<
  ReturnType<ReturnType<Page["context"]>["newCDPSession"]>
>;

/** Dispara um evento de toque real via CDP (gera pointer events touch). */
async function dispatchTouch(
  client: CDP,
  type: "touchStart" | "touchMove" | "touchEnd",
  points: Pt[],
) {
  await client.send("Input.dispatchTouchEvent", {
    type,
    touchPoints: points.map((pt) => ({
      x: pt.x,
      y: pt.y,
      id: pt.id,
      radiusX: 1,
      radiusY: 1,
      force: 1,
    })),
  });
}

/** Arrasta um dedo de `from` até `to` em passos suaves. */
async function touchDrag(
  page: Page,
  client: CDP,
  from: Pt,
  to: Pt,
  steps = 8,
) {
  await dispatchTouch(client, "touchStart", [from]);
  for (let i = 1; i <= steps; i++) {
    const point = {
      id: from.id,
      x: from.x + ((to.x - from.x) * i) / steps,
      y: from.y + ((to.y - from.y) * i) / steps,
    };
    await dispatchTouch(client, "touchMove", [point]);
    await page.waitForTimeout(16);
  }
  await dispatchTouch(client, "touchEnd", []);
}

async function setupBoard(page: Page) {
  await createProject(page, "Gestos mobile");
  await page.goto("/canvas");
  await openCanvasMenuButton(page);
  await page.getByRole("menuitem", { name: "Nova ideia" }).click();
  const card = page.locator("div[data-card-id]").first();
  await expect(card).toBeVisible();
  await expect(card.locator(".ProseMirror")).toBeVisible();
  // Fecha o overlay transitório do Radix antes de tocar no board.
  await page.keyboard.press("Escape");
  const board = page.locator("[data-slot='canvas-board']");
  const box = (await board.boundingBox())!;
  // Canto inferior direito é a nav "Mais": o ponto vazio fica acima dela.
  await page.mouse.click(box.x + box.width - 40, box.y + box.height - 200);
  await expect(card.locator(".ProseMirror")).toHaveCount(0);
  return card;
}

test("canvas mobile: toque seleciona e toque no fundo deseleciona", async ({
  page,
}) => {
  const card = await setupBoard(page);
  const box = (await card.boundingBox())!;
  await page.touchscreen.tap(box.x + 30, box.y + 20);
  await expect(card.locator(":scope > div").first()).toHaveClass(/ring-2/);

  const board = (await page
    .locator("[data-slot='canvas-board']")
    .boundingBox())!;
  // Canto inferior direito é a nav "Mais": toque no vazio acima dela.
  await page.touchscreen.tap(
    board.x + board.width - 40,
    board.y + board.height - 200,
  );
  await expect(card.locator(":scope > div").first()).not.toHaveClass(/ring-2/);
});

test("canvas mobile: arrastar sobre um card prioriza o pan do canvas", async ({
  page,
}) => {
  const card = await setupBoard(page);
  const world = page.locator("[data-slot='canvas-world']");
  const before = await world.evaluate((node) => node.style.transform);
  const leftBefore = await card.evaluate((node) => node.style.left);

  const box = (await card.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  await touchDrag(
    page,
    client,
    { x: box.x + 30, y: box.y + 20, id: 0 },
    { x: box.x + 160, y: box.y + 80, id: 0 },
  );

  // O plano andou (pan) e o card ficou no lugar no mundo.
  await expect
    .poll(() => world.evaluate((node) => node.style.transform))
    .not.toBe(before);
  await expect
    .poll(() => card.evaluate((node) => node.style.left))
    .toBe(leftBefore);
});

test("canvas mobile: hold de 0,5 s em card selecionado arma o movimento", async ({
  page,
}) => {
  const card = await setupBoard(page);
  const box = (await card.boundingBox())!;
  await page.touchscreen.tap(box.x + 30, box.y + 20);
  await expect(card.locator(":scope > div").first()).toHaveClass(/ring-2/);
  const leftBefore = await card.evaluate((node) => node.style.left);

  const client = await page.context().newCDPSession(page);
  const start = { x: box.x + 30, y: box.y + 20, id: 0 };
  await dispatchTouch(client, "touchStart", [start]);
  // Segura parado além dos 0,5 s: trava o canvas e arma o card.
  await page.waitForTimeout(650);
  for (let i = 1; i <= 8; i++) {
    await dispatchTouch(client, "touchMove", [
      { id: 0, x: start.x + (120 * i) / 8, y: start.y },
    ]);
    await page.waitForTimeout(16);
  }
  await dispatchTouch(client, "touchEnd", []);

  await expect
    .poll(() => card.evaluate((node) => node.style.left))
    .not.toBe(leftBefore);
});

test("canvas mobile: pinch de dois dedos dá zoom", async ({ page }) => {
  await setupBoard(page);
  const world = page.locator("[data-slot='canvas-world']");
  const before = await world.evaluate((node) => node.style.transform);
  const client = await page.context().newCDPSession(page);

  const a = { x: 120, y: 320, id: 0 };
  const b = { x: 220, y: 320, id: 1 };
  await dispatchTouch(client, "touchStart", [a, b]);
  for (let i = 1; i <= 8; i++) {
    await dispatchTouch(client, "touchMove", [
      { ...a, x: 120 - i * 8 },
      { ...b, x: 220 + i * 8 },
    ]);
    await page.waitForTimeout(16);
  }
  await dispatchTouch(client, "touchEnd", []);

  await expect
    .poll(() => world.evaluate((node) => node.style.transform))
    .not.toBe(before);
});
