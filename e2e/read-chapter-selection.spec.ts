import { expect, test } from "@playwright/test";

import {
  chapterLink,
  createChapter,
  createProject,
  openChapterEditor,
} from "./helpers";

test("o modo leitura abre o capítulo escolhido, não o primeiro", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const projectUrl = await createProject(page, "Projeto Leitura Seletor");
  const entries = [
    { title: "Capítulo Um", text: "MARCADOR UM" },
    { title: "Capítulo Dois", text: "MARCADOR DOIS" },
    { title: "Capítulo Três", text: "MARCADOR TRES" },
  ];

  for (const entry of entries) {
    await page.goto(projectUrl);
    await createChapter(page, entry.title);
    await openChapterEditor(page, entry.title);
    const editor = page.locator(".ProseMirror");
    await editor.click();
    await page.keyboard.type(entry.text);
    await expect(page.getByTestId("save-status")).toContainText("Salvo", {
      timeout: 5_000,
    });
  }

  // Clique na lista do projeto: o link leva o id do capítulo na query.
  await page.goto(projectUrl);
  await chapterLink(page, "Capítulo Dois").first().click();
  await expect(page).toHaveURL(/\/read/);
  await expect(
    page.getByRole("heading", { name: "Capítulo Dois" }),
  ).toBeVisible();
  await expect(page.locator(".ProseMirror")).toContainText("MARCADOR DOIS");

  // O seletor interno também troca o capítulo efetivamente exibido.
  await page.getByRole("button", { name: "Escolher capítulo" }).click();
  await page.getByRole("button", { name: /Capítulo Três/ }).click();
  await expect(
    page.getByRole("heading", { name: "Capítulo Três" }),
  ).toBeVisible();
  await expect(page.locator(".ProseMirror")).toContainText("MARCADOR TRES");
});
