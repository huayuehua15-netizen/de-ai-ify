import { expect, test } from "@playwright/test";

/**
 * 模型设置页的「启用 / 停用」链路（docs §10.1：左侧列已配置项要带启用状态）。
 *
 * 这条链路的坑不在按钮能不能点，而在**停用之后两端是否一致**：
 * 后端 `resolve_for_engine` 会把停用的 id 一律按 404「不存在或已停用」拒掉，
 * 所以前端下拉里只要还留着它，用户就是在一个必然失败的选项上点来点去。
 *
 * 用例特意**不碰** `e2e-fake`（那是指向假上游的默认供应商，rewrite/privacy
 * 都靠它）：自己建一条指向不可达端点的临时供应商，用完删掉。这样即使
 * 断言失败中途崩了，也不会把别的 spec 的前提弄没。
 */

const stamp = () => Date.now();

type Provider = { id: string; name: string; enabled: boolean };

async function createTemp(request: import("@playwright/test").APIRequestContext, name: string) {
  const resp = await request.post("/api/v1/providers", {
    data: {
      name,
      kind: "openai",
      // 不可达但不影响：只验证「出现在下拉里 / 不出现在下拉里」，从不真的调用它
      base_url: "http://127.0.0.1:9/v1",
      api_key: "sk-e2e-toggle",
      default_model: "e2e-toggle-model",
    },
  });
  expect(resp.status()).toBe(201);
  return (await resp.json()) as Provider;
}

test.describe("供应商启用状态", () => {
  test("停用后工作台下拉里消失，恢复后回来", async ({ page, request }) => {
    const name = `e2e-停用-${stamp()}`;
    const cfg = await createTemp(request, name);

    try {
      // —— 初始：启用中，工作台下拉里有它 ——
      await page.goto("/");
      const select = page.locator("select").first();
      await expect(select.locator("option", { hasText: name })).toHaveCount(1);

      // —— 在设置页停用 ——
      await page.goto("/settings");
      const row = page.locator("aside li", { hasText: name });
      await expect(row).toBeVisible();
      await row.getByRole("button", { name: "停用", exact: true }).click();
      // 行上要能看出「已停用」，否则用户不知道刚才那一脚踢到哪了
      await expect(row).toContainText("已停用");
      await expect(row.getByRole("button", { name: "启用", exact: true })).toBeVisible();

      // 后端真的落库了（不是只改了本地 state）
      const rows = (await (await request.get("/api/v1/providers")).json()) as Provider[];
      expect(rows.find((r) => r.id === cfg.id)?.enabled).toBe(false);

      // —— 工作台下拉里不该再有这个选项 ——
      await page.goto("/");
      await expect(page.locator("select").first().locator("option", { hasText: name })).toHaveCount(
        0,
      );

      // —— 恢复启用 ——
      await page.goto("/settings");
      await page
        .locator("aside li", { hasText: name })
        .getByRole("button", { name: "启用", exact: true })
        .click();
      await expect(
        page.locator("aside li", { hasText: name }).getByRole("button", { name: "停用", exact: true }),
      ).toBeVisible();

      await page.goto("/");
      await expect(page.locator("select").first().locator("option", { hasText: name })).toHaveCount(1);
    } finally {
      await request.delete(`/api/v1/providers/${cfg.id}`);
    }
  });

  test("默认项被停用后，详情区如实说明它不会参与改写", async ({ page, request }) => {
    const name = `e2e-默认停用-${stamp()}`;
    const cfg = await createTemp(request, name);
    await request.post(`/api/v1/providers/${cfg.id}/default`);

    try {
      await page.goto("/settings");
      const row = page.locator("aside li", { hasText: name });
      await expect(row).toContainText("默认");
      await row.getByRole("button", { name: "停用", exact: true }).click();

      await expect(page.getByText(/已停用 —— 改写时不会使用/)).toBeVisible();
    } finally {
      await request.delete(`/api/v1/providers/${cfg.id}`);
    }
  });
});
