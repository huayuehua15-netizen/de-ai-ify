import { expect, test } from "@playwright/test";

/**
 * 自定义风格链路的端到端验证（docs §6.1、§10.1 的 `/styles`）。
 *
 * 这条链路的坑不在「表单能不能存」，而在**存完之后两端是否认**：
 * 自定义风格的 id 是 32 位 hex，工作台要靠 `fetchStyles()` 的映射才能把
 * `natural` 之外的 id 显示成人能读的名字；版本 Tabs 同理（`labels`）。
 * 另外「把描述清空」曾经静默无效——`PATCH` 按 `if v is not None` 过滤，
 * 显式传 `null` 被当成「没传」（见 docs §15 M5 实现注记）。这里一并钉住。
 */

const PROMPT = "每段不超过三句，先给结论；删掉「首先/其次/最后」这类过渡词。";

test.describe("自定义风格", () => {
  test("创建后出现在工作台，改名能同步，删除后消失", async ({ page }) => {
    const stamp = Date.now();
    const name = `e2e-风格-${stamp}`;
    const renamed = `e2e-改名-${stamp}`;

    await page.goto("/styles");

    // —— 创建 ——
    await page.getByPlaceholder(/周报体/).fill(name);
    await page.getByPlaceholder(/结论先行/).fill("初始描述");
    await page.getByPlaceholder(/每段不超过三句/).fill(PROMPT);
    await page.getByRole("button", { name: "创建风格" }).click();
    await expect(page.getByText("已创建，可回到编辑器勾选使用")).toBeVisible();

    // 左侧自定义列表里得能看到它（内置区是只读的 <li>，能点的是自定义）
    const customItem = page.locator("aside button", { hasText: name });
    await expect(customItem).toBeVisible();

    // —— 工作台认得这个 id：chip 上显示的是名字，不是 32 位 hex ——
    await page.goto("/");
    const chip = page.getByRole("button", { name, exact: true });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");

    // —— 改名 + 清空描述：后者曾经静默失败 ——
    await page.goto("/styles");
    await page.locator("aside button", { hasText: name }).click();
    await page.getByPlaceholder(/周报体/).fill(renamed);
    await page.getByPlaceholder(/结论先行/).fill("");
    await page.getByRole("button", { name: "保存修改" }).click();
    await expect(page.getByText("已保存修改")).toBeVisible();

    // 描述确实被清空了，而不是「保存成功但什么都没变」
    await expect(page.locator("aside button", { hasText: renamed })).toContainText("（无描述）");

    // 工作台的 chip 跟着改名
    await page.goto("/");
    await expect(page.getByRole("button", { name: renamed, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);

    // —— 删除：内置风格删不掉，自定义的要真删掉 ——
    await page.goto("/styles");
    await page.locator("aside button", { hasText: renamed }).click();
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "删除", exact: true }).click();
    await expect(page.getByText("已删除", { exact: true })).toBeVisible();
    await expect(page.locator("aside button", { hasText: renamed })).toHaveCount(0);
  });

  test("内置风格只读：列表里没有删除按钮，也点不进表单", async ({ page }) => {
    await page.goto("/styles");

    const builtin = page.locator("aside section").first();
    await expect(builtin).toContainText("只读");
    // 内置风格是 <li> 纯展示，不是可点条目
    await expect(builtin.locator("button")).toHaveCount(0);

    // 表单默认处于「新建」态，此时没有删除按钮
    await expect(page.getByRole("button", { name: "创建风格" })).toBeVisible();
    await expect(page.getByRole("button", { name: "删除", exact: true })).toHaveCount(0);
  });
});
