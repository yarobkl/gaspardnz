import { test, expect } from "@playwright/test";

const BASE = "http://localhost:4319";
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`Public site consent startup ${viewport.width}px`, () => {
    test.use({ viewport, locale: "fr-FR" });
    for (const decision of ["none", "Tout refuser", "Tout accepter"]) {
      test(`fresh session, ${decision}`, async ({ page }) => {
        // Do not generate any real analytics or destination-side events in test.
        await page.route("**/*", route => {
          const u = new URL(route.request().url());
          if (u.origin === BASE && route.request().method() === "GET") return route.continue();
          return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
        });
        const errors = [];
        page.on("pageerror", e => errors.push(e.message));
        await page.goto("/");
        await expect(page.getByLabel("Ouvrir le menu")).toBeVisible();
        await expect(page.getByRole("dialog", { name: "Vos choix de confidentialité" })).toBeVisible();
        if (decision !== "none") {
          await page.getByRole("button", { name: decision, exact: true }).click();
          await expect(page.getByRole("dialog", { name: "Vos choix de confidentialité" })).not.toBeVisible();
          await page.reload();
          await expect(page.getByLabel("Ouvrir le menu")).toBeVisible();
          await page.getByLabel("Ouvrir le menu").click();
          await expect(page.getByRole("button", { name: "Showroom" })).toBeVisible();
        }
        expect(errors).toEqual([]);
      });
    }
  });
}
