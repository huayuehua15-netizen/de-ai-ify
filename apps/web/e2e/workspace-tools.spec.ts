import { expect, test } from "@playwright/test";

import { ensureFakeProvider } from "./helpers";

/**
 * 工作台三件「README 说了、界面上曾经没有」的事：复制、重新评分、草稿。
 *
 * 为什么这三条必须进 e2e 而不是单测：
 *   - 复制走的是 `navigator.clipboard` / `execCommand`，两者都是浏览器 API，
 *     Vitest 的 node 环境里根本没有；顺带验证裁剪提示是 **绿色 status** 而不是错误条；
 *   - 重新评分要真的改到 `versions` 里的 `scoreAfter` / `delta`，这是 React 状态联动；
 *   - 草稿的难点全在 `localStorage` + hydration 时序（`setTimeout(0)` 恢复那一手），
 *     刷新一次才知道对不对。
 */

const AI_TEXT =
  "在当今社会，人工智能技术正在快速发展。首先，它提升了工作效率；" +
  "其次，它降低了运营成本；最后，它优化了用户体验。综上所述，" +
  "人工智能具有重要意义，值得我们进行深入探讨与研究。";

test.describe("工作台工具：复制 / 重新评分 / 草稿", () => {
  test.beforeEach(async ({ request, context }) => {
    const ok = await ensureFakeProvider(request);
    test.skip(!ok, "假上游或后端没起来（见 e2e/helpers.ts）");
    // Chromium 下 `navigator.clipboard` 需要显式授权，否则 writeText 直接 reject
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  });

  test("复制全文：真的进了剪贴板，提示走绿色 status", async ({ page }) => {
    await page.goto("/");
    await page.locator("textarea").fill(AI_TEXT);
    // 等评分出来再点，否则按钮还在空态（`text.trim().length > 0` 才渲染）
    await expect(page.getByTestId("score-value")).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "复制全文" }).click();

    // 提示文案带字数，且是 role=status（绿色的轻提示），不是 alert-rose 错误条
    await expect(page.getByRole("status")).toContainText("已复制编辑区全文");
    await expect(page.getByRole("status")).toContainText(`${AI_TEXT.length}`);

    // 真的写进去了，不只是弹了个提示
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    expect(clip).toBe(AI_TEXT);

    // 轻提示几秒后自散（2600ms），不该一直挂在页面上
    await expect(page.getByRole("status")).toHaveCount(0, { timeout: 8_000 });
  });

  test("清空：正文、评分、本地草稿一起清", async ({ page }) => {
    await page.goto("/");
    await page.locator("textarea").fill(AI_TEXT);
    await expect(page.getByTestId("score-value")).toBeVisible({ timeout: 15_000 });

    // 先让草稿真的落盘（写入节流 800ms）
    await page.waitForFunction(() => localStorage.getItem("deaiify:draft:v1") !== null, null, {
      timeout: 5_000,
    });

    await page.getByRole("button", { name: "清空" }).click();

    await expect(page.locator("textarea")).toHaveValue("");
    // 评分面板回到空态
    await expect(page.getByText("粘贴文本后自动评分")).toBeVisible();
    // 草稿键也删了——否则刷新后幽灵正文又回来了
    expect(await page.evaluate(() => localStorage.getItem("deaiify:draft:v1"))).toBeNull();

    await page.reload();
    await expect(page.locator("textarea")).toHaveValue("");
    await expect(page.getByText(/已恢复上次未完成的草稿/)).toHaveCount(0);
  });

  test("手动清空正文后刷新，不该再弹回旧草稿", async ({ page }) => {
    // 「清空」按钮走的是 handleClearText（显式 clearDraft），这条路一直是通的；
    // 真正的坑是用户自己按 Backspace/Ctrl+A+Delete 把正文删光——写入 effect 里
    // 曾经有个 `if (!text.trim()) return` 的提前返回，让 saveDraft 的删键分支
    // 永远跑不到，于是刷新后旧草稿又回来了。
    await page.goto("/");
    await page.locator("textarea").fill(AI_TEXT);
    await page.waitForFunction(() => localStorage.getItem("deaiify:draft:v1") !== null, null, {
      timeout: 5_000,
    });

    await page.locator("textarea").fill("");
    await page.waitForFunction(() => localStorage.getItem("deaiify:draft:v1") === null, null, {
      timeout: 5_000,
    });

    await page.reload();
    await expect(page.locator("textarea")).toHaveValue("");
    await expect(page.getByText(/已恢复上次未完成的草稿/)).toHaveCount(0);
  });

  test("草稿：刷新后正文回来，且能给一条可丢弃的提示", async ({ page }) => {
    await page.goto("/");
    await page.locator("textarea").fill(AI_TEXT);
    await page.waitForFunction(() => localStorage.getItem("deaiify:draft:v1") !== null, null, {
      timeout: 5_000,
    });

    await page.reload();

    // 正文被恢复 + 顶部提示条（说明只存在这台设备的浏览器里）
    await expect(page.locator("textarea")).toHaveValue(AI_TEXT);
    const bar = page.getByText(/已恢复上次未完成的草稿/);
    await expect(bar).toBeVisible();

    // 「知道了」只收起提示，正文继续留着（用户说：我知道它是旧的，别念了）
    await page.getByRole("button", { name: "知道了" }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.locator("textarea")).toHaveValue(AI_TEXT);

    // 「丢掉草稿」是明确的意思表示：正文与 localStorage 一起清
    await page.reload();
    await expect(bar).toBeVisible();
    await page.getByRole("button", { name: "丢掉草稿" }).click();
    await expect(page.locator("textarea")).toHaveValue("");
    expect(await page.evaluate(() => localStorage.getItem("deaiify:draft:v1"))).toBeNull();
  });

  test("重新评分：只刷新 Δ，正文与闸门结论不动", async ({ page }) => {
    await page.goto("/");
    await page.locator("textarea").fill(AI_TEXT);
    await expect(page.getByTestId("score-value")).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /一键改写（\d+）/ }).click();
    const adopt = page.getByRole("button", { name: "采纳" }).first();
    await expect(adopt).toBeVisible({ timeout: 30_000 });

    // 记下点之前的版本正文与 Δ，之后要证明「只动了分数，没动正文」
    const rescore = page.getByRole("button", { name: "重新评分" }).first();
    await expect(rescore).toBeVisible();
    await expect(rescore).toBeEnabled();

    // 「复制这一版」拿到的就是该版正文，用它作为对照物
    await page.getByRole("button", { name: "复制这一版" }).click();
    const versionText = await page.evaluate(() => navigator.clipboard.readText());
    expect(versionText.length).toBeGreaterThan(0);

    await rescore.click();

    // 纯本地 /analyze，不产生模型调用；提示带档位文案
    await expect(page.getByRole("status")).toContainText("重新评分", { timeout: 20_000 });
    await expect(page.getByRole("status")).toContainText(/AI 味 \d+/);

    // 正文没变：再复制一次还是同一段
    await page.getByRole("button", { name: "复制这一版" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(versionText);

    // 闸门徽章还在（重新评分不改写改写当时的事实）
    await expect(page.getByText(/通过|弱通过|未通过|未校验/).first()).toBeVisible();
  });

  test("节流窗口内跳页：最后几个字不丢，回来还能恢复", async ({ page }) => {
    await page.goto("/");
    const text = `${AI_TEXT}（打完立刻离开，不等 800ms 节流）`;
    await page.locator("textarea").fill(text);

    // 不等草稿落盘：立刻点顶部导航离开编辑器（组件卸载会清掉节流定时器）
    await page.getByRole("link", { name: "历史", exact: true }).click();
    await expect(page.getByRole("heading", { name: "改写历史" })).toBeVisible();

    // 离开那一刻应已同步补写，而不是只留下 800ms 前的旧内容
    const raw = await page.evaluate(() => localStorage.getItem("deaiify:draft:v1"));
    expect(raw).toContain("打完立刻离开");

    // 回到编辑器：正文整段恢复，提示照常出现
    await page.getByRole("link", { name: "编辑器", exact: true }).click();
    await expect(page.locator("textarea")).toHaveValue(text);
    await expect(page.getByText(/已恢复上次未完成的草稿/)).toBeVisible();
  });
});
