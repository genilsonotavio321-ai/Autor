import { expect, test, type Page } from "@playwright/test";

import {
  addCharacter,
  createProject,
  openCanvasMenu,
  openCanvasMenuButton,
} from "./helpers";

/** Cria um projeto e entra no canvas com `count` cards (edição inline fechada). */
async function setupCanvas(page: Page, count: number) {
  await createProject(page, "Gestos");
  await page.goto("/canvas");
  for (let i = 0; i < count; i++) {
    await openCanvasMenuButton(page);
    await page.getByRole("menuitem", { name: "Nova ideia" }).click();
    const editor = page.locator("div[data-card-id] .ProseMirror").first();
    await expect(editor).toBeVisible();
    await page.keyboard.press("Escape");
    const board = page.locator("[data-slot='canvas-board']");
    const box = (await board.boundingBox())!;
    await page.mouse.click(
      box.x + box.width - 60,
      box.y + box.height - 60,
    );
    await expect(editor).toHaveCount(0);
  }
}

/** Localizador estável: a lista reordena quando um card é movido. */
function cardById(page: Page, id: string) {
  return page.locator(`div[data-card-id="${id}"]`);
}

test("canvas: página inteira com menu por toque longo", async ({ page }) => {
  await createProject(page, "Tela cheia");
  await page.goto("/canvas");

  // O chrome da página sumiu: sem título, sem abas.
  await expect(page.getByRole("heading", { name: "Canvas" })).toHaveCount(0);
  await expect(page.getByRole("tablist")).toHaveCount(0);
  const board = page.locator("[data-slot='canvas-board']");
  const box = (await board.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.height).toBeGreaterThan(viewport.height - 120);

  // Toque longo num espaço vazio abre o botão flutuante do menu.
  await page.mouse.move(box.x + box.width - 60, box.y + box.height - 60);
  await page.mouse.down();
  await page.waitForTimeout(1_300);
  await page.mouse.up();
  const fab = page.getByRole("button", { name: "Menu do canvas" });
  await expect(fab).toBeVisible();
  await fab.click();
  await expect(
    page.getByRole("menuitem", { name: "Nova ideia" }),
  ).toBeVisible();
  // Esc fecha o menu; o botão flutuante vai junto.
  await page.keyboard.press("Escape");
  await expect(fab).toHaveCount(0);
});

test("canvas: gestos de mouse — arraste, hold e seleção múltipla", async ({
  page,
}) => {
  await setupCanvas(page, 2);
  const firstId = (await page
    .locator("div[data-card-id]")
    .first()
    .getAttribute("data-card-id"))!;
  const secondId = (await page
    .locator("div[data-card-id]")
    .nth(1)
    .getAttribute("data-card-id"))!;
  const first = cardById(page, firstId);
  const second = cardById(page, secondId);

  // 1º toque seleciona; arrastar um card selecionado move o node 250/40 px
  // (zoom 1: px de tela = px de conteúdo). Sem Shift não há snap.
  await first.click({ position: { x: 30, y: 20 } });
  await expect(first.locator(":scope > div").first()).toHaveClass(/ring-2/);
  const leftBefore = parseFloat(await first.evaluate((el) => el.style.left));
  const topBefore = parseFloat(await first.evaluate((el) => el.style.top));
  const box = (await first.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 280, box.y + 60, { steps: 8 });
  await page.mouse.up();
  await expect(first).toHaveCSS("left", `${leftBefore + 250}px`);
  await expect(first).toHaveCSS("top", `${topBefore + 40}px`);

  // Tap troca a seleção; Ctrl+clique acumula; Esc limpa tudo.
  await second.click({ position: { x: 30, y: 20 } });
  await expect(second.locator(":scope > div").first()).toHaveClass(/ring-2/);
  await first.click({ modifiers: ["Control"], position: { x: 30, y: 20 } });
  await expect(first.locator(":scope > div").first()).toHaveClass(/ring-2/);
  await page.keyboard.press("Escape");
  await expect(first.locator(":scope > div").first()).not.toHaveClass(/ring-2/);
  await expect(second.locator(":scope > div").first()).not.toHaveClass(/ring-2/);
});

test("canvas: edição inline salva ao clicar fora e pelo menu", async ({
  page,
}) => {
  await setupCanvas(page, 1);
  const card = page.locator("div[data-card-id]").first();

  // 1º toque seleciona, 2º abre a edição já com o cursor no texto.
  await card.click();
  await card.click();
  const editor = card.locator(".ProseMirror");
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("Rumo norte");

  // Clicar fora do node salva e fecha a edição.
  const board = (await page
    .locator("[data-slot='canvas-board']")
    .boundingBox())!;
  await page.mouse.click(
    board.x + board.width - 60,
    board.y + board.height - 60,
  );
  await expect(editor).toHaveCount(0);
  await expect(page.getByText("Rumo norte")).toBeVisible();

  // O card selecionado oferece as ações no menu flutuante.
  await card.click({ position: { x: 30, y: 20 } });
  await expect(card.locator(":scope > div").first()).toHaveClass(/ring-2/);
  await openCanvasMenuButton(page);
  await page.getByRole("menuitem", { name: "Editar" }).click();
  await expect(card.locator(".ProseMirror")).toBeVisible();
  await page.keyboard.press("Escape");
});

test("canvas: alça de conexão cria link e grip redimensiona", async ({
  page,
}) => {
  await setupCanvas(page, 2);
  const firstId = (await page
    .locator("div[data-card-id]")
    .first()
    .getAttribute("data-card-id"))!;
  const secondId = (await page
    .locator("div[data-card-id]")
    .nth(1)
    .getAttribute("data-card-id"))!;
  const first = cardById(page, firstId);
  const second = cardById(page, secondId);

  // Seleciona o 1º para as alças ficarem visíveis e pega a alça direita.
  await first.click({ position: { x: 30, y: 20 } });
  const handle = first.locator('button[aria-label*="pelo direita"]');
  await expect(handle).toBeVisible();
  const handleBox = (await handle.boundingBox())!;
  const target = (await second.boundingBox())!;
  const widthBefore = parseFloat(
    await first.evaluate((el) => el.style.width || "224"),
  );
  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2,
  );
  await page.mouse.down();
  // Os cards ficam em cascata: mira o canto do 2º, fora da área do 1º.
  await page.mouse.move(
    target.x + target.width - 10,
    target.y + target.height - 10,
    { steps: 8 },
  );
  await page.mouse.up();
  // A linha de hit é um <line> SVG com aria-label: `getByRole` não a expõe.
  await expect(
    page.locator('line[aria-label*="Remover conexão entre"]'),
  ).toBeVisible();

  // Grip no canto: redimensiona ao vivo e persiste o tamanho.
  const grip = (await first.boundingBox())!;
  await page.mouse.move(grip.x + grip.width, grip.y + grip.height);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width + 120, grip.y + grip.height + 60, {
    steps: 6,
  });
  await page.mouse.up();
  await expect(first).toHaveCSS("width", `${widthBefore + 120}px`);
});

test("canvas: node de ficha abre a ficha", async ({ page }) => {
  await createProject(page, "Fichas");
  await addCharacter(page, "Aurora");
  await page.goto("/canvas");

  await openCanvasMenu(page);
  await page.getByRole("menuitem", { name: "Adicionar ficha" }).click();
  await page.getByRole("button", { name: "Aurora", exact: true }).click();

  const fichaNode = page
    .locator("div[data-card-id]")
    .filter({ hasText: "Aurora" });
  await expect(fichaNode).toBeVisible();
  await expect(fichaNode.getByText("Personagem")).toBeVisible();

  // 1º toque seleciona, 2º abre a ficha (MentionSheet, sem "Voltar ao texto").
  await fichaNode.click();
  await fichaNode.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aurora" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("canvas: quadro criado salva o canvas automaticamente", async ({
  page,
}) => {
  await setupCanvas(page, 1);

  // Cria o quadro: ele vira o "arquivo" ativo do canvas.
  await openCanvasMenu(page);
  await page.getByRole("menuitem", { name: "Criar quadro" }).click();
  await page.getByLabel("Nome do quadro").fill("Enredo A");
  await page.getByRole("button", { name: "Criar quadro" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();

  // Move o card selecionado: o quadro ativo acompanha automaticamente.
  const cardId = (await page
    .locator("div[data-card-id]")
    .first()
    .getAttribute("data-card-id"))!;
  const card = cardById(page, cardId);
  await card.click({ position: { x: 30, y: 20 } });
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 130, box.y + 60, { steps: 8 });
  await page.mouse.up();
  const expectedLeft = parseFloat(await card.evaluate((el) => el.style.left));
  // Deixa o autosave (debounce 800ms) gravar antes de recarregar.
  await page.waitForTimeout(1_200);

  // Recarrega e carrega o quadro: a posição movida persistiu no "arquivo".
  await page.reload();
  await openCanvasMenu(page);
  await page.getByRole("menuitem", { name: "Quadros" }).click();
  await page.getByRole("button", { name: "Carregar quadro Enredo A" }).click();
  await page.getByRole("button", { name: "Carregar", exact: true }).click();
  // O quadro hidrata os cards com ids novos: compara a posição do card.
  const restored = page.locator("div[data-card-id]").first();
  await expect(restored).toBeVisible();
  await expect(restored).toHaveCSS("left", `${expectedLeft}px`);
});
