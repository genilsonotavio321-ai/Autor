import { expect, test } from "@playwright/test";

import {
  createChapter,
  createProject,
  openChapterEditor,
} from "./helpers";

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

test.describe("Motor de escrita — celular (390×844)", () => {
  test("toque no ghost entra no texto, no undo e no histórico de versões", async ({
    page,
  }) => {
    test.setTimeout(180_000);

    const projectUrl = await createProject(page, "Projeto Motor");
    await createChapter(page, "Capítulo 1");
    await openChapterEditor(page, "Capítulo 1");

    // O banco de frases vem do próprio manuscrito: a primeira ocorrência
    // precisa estar salva antes de o segundo capítulo abrir.
    let editor = page.locator(".ProseMirror");
    await editor.click();
    await page.keyboard.type("No início da noite o sino tocou.");
    await expect(page.getByTestId("save-status")).toContainText("Salvo", {
      timeout: 8_000,
    });
    // O banco de frases é incrementado pelo scan de 800 ms; esperar o achado
    // garante que a primeira ocorrência já entrou antes de trocar de capítulo.
    const findingsPanel = page.getByRole("region", {
      name: "Achados do motor",
    });
    await expect(findingsPanel).toBeVisible({ timeout: 8_000 });

    // Ocultar desliza o painel para fora; o botão abaixo do expandir traz de volta.
    await findingsPanel
      .getByRole("button", { name: "Ocultar achados do motor" })
      .click();
    await expect(findingsPanel).toBeHidden({ timeout: 3_000 });
    const restorePanel = page.getByRole("button", {
      name: "Mostrar achados do motor",
    });
    await expect(restorePanel).toBeVisible();
    await restorePanel.click();
    await expect(findingsPanel).toBeVisible();

    await page.goto(projectUrl);
    await expect(
      page.getByRole("button", { name: "Novo capítulo" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Novo capítulo" }).click();
    await expect(page.locator('a[href*="chapter="]')).toHaveCount(2);
    // A leitura aplica o deep link de forma assíncrona e limpa a query; nesse
    // intervalo "Editar capítulo" ainda aponta para o capítulo anterior.
    const chapterHref = await page
      .getByRole("link", { name: /Novo capítulo$/ })
      .getAttribute("href");
    const chapterId = new URL(chapterHref!, page.url()).searchParams.get(
      "chapter",
    )!;
    await page.goto(`/write/${chapterId}`);
    editor = page.locator(".ProseMirror");
    await expect(editor).toHaveText("");
    await editor.click();
    await page.keyboard.type("No início da");

    const ghost = page.locator("button[data-engine-ghost]");
    await expect(ghost).toBeVisible({ timeout: 12_000 });
    await expect(ghost).toContainText("noite");

    const box = (await ghost.boundingBox())!;
    expect(box.height, "alvo de toque do ghost").toBeGreaterThanOrEqual(44);
    expect(box.x, "ghost começa fora da tela").toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, "ghost termina fora da tela").toBeLessThanOrEqual(
      390 + 1,
    );

    await ghost.tap();
    await expect(ghost).toHaveCount(0);
    await expect(editor).toContainText("No início da noite");
    await expect(page.getByTestId("save-status")).toContainText("Salvo", {
      timeout: 8_000,
    });

    // Tab permanece nativo: o widget só intercepta Escape.
    const beforeTab = await editor.textContent();
    await page.keyboard.press("Tab");
    expect(await editor.textContent()).toBe(beforeTab);

    // A transação do aceite é uma transação normal do editor, então undo/redo a enxergam.
    const undo = page.getByRole("button", { name: "Desfazer" });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(editor).not.toContainText("No início da noite");
    await page.getByRole("button", { name: "Refazer" }).click();
    await expect(editor).toContainText("No início da noite");

    await page.getByRole("button", { name: "Versões anteriores" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Salvar versão agora" }).click();
    await expect(dialog.getByText("Manual", { exact: true })).toBeVisible({
      timeout: 8_000,
    });

    await expectNoHorizontalScroll(page);
  });
});

async function expectNoHorizontalScroll(page: import("@playwright/test").Page) {
  const widths = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    widths.scrollWidth,
    `rolagem horizontal (${widths.scrollWidth} > ${widths.innerWidth})`,
  ).toBeLessThanOrEqual(widths.innerWidth + 1);
}
