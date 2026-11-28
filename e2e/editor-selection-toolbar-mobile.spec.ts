import { expect, test } from "@playwright/test";

import { createChapter, createProject, openChapterEditor } from "./helpers";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test("no celular a barra fica acima do teclado e do menu nativo", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await createProject(page, "Projeto Toolbar Mobile");
  await page.goto(page.url());
  await createChapter(page, "Capítulo Mobile");
  await openChapterEditor(page, "Capítulo Mobile");
  const editor = page.locator(".ProseMirror");
  await editor.click();
  await page.keyboard.type("Trecho para selecionar no celular.");
  // `selectText()` usa Ctrl+A no mobile e abre o diálogo global de busca.
  await editor.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });

  const toolbar = page.getByRole("toolbar", {
    name: "Formatação da seleção",
  });
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toHaveAttribute("data-toolbar-mode", "above-keyboard");

  // visualViewport encolhido = teclado digital aberto.
  await page.evaluate(() => {
    const fake = new EventTarget();
    Object.defineProperties(fake, {
      width: { value: 390 },
      height: { value: 500 },
      offsetTop: { value: 40 },
      scale: { value: 1 },
    });
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: fake,
    });
    window.dispatchEvent(new Event("resize"));
  });

  // innerHeight 844 - (viewport 500 + offsetTop 40) = 304 px de teclado.
  await expect(toolbar).toHaveAttribute("data-keyboard-inset", "304");
  const bottom = await toolbar.evaluate(
    (element) => Number.parseFloat(getComputedStyle(element).bottom) || 0,
  );
  // 304 px de teclado + 56 px reservados para copiar/colar do sistema.
  expect(bottom).toBeGreaterThanOrEqual(360);
});
