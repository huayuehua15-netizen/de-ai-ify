import { expect, test } from "@playwright/test";

/**
 * 词库链路（docs §5.6、§7.2）的端到端验证。
 *
 * 这条链路曾经是断的：`/lexicon` 页能把词条写进库，但工作台从不把
 * `lexicon_ids` 发给后端，用户建完词库回到编辑器发现分数纹丝不动。
 * 所以这里断言的不是"接口能收这个字段"，而是**页面上勾一下真的会改变评分**。
 */

const TERM = "复购率";
// 干净载体：cliche 维度本来是 0，加自定义词条后才会明显跳分（见 test_api_batch 的同款坑）
const CLEAN_TEXT = "这条路走通了，复购率还行，明年接着冲。";

test.describe("自定义词库参与评分", () => {
  test("勾选词库后，同一段文本的分数变高", async ({ page, request }) => {
    // 前置：建一个只含该词条的词库（DB 是 e2e 专用的，重复建用唯一名避开冲突）
    const name = `e2e-词库-${Date.now()}`;
    const created = await request.post("/api/v1/lexicons", {
      data: { name, terms: [{ term: TERM, layer: "cliches" }] },
    });
    expect(created.ok()).toBe(true);
    const lid = (await created.json()).id as string;

    await page.goto("/");
    await page.getByRole("textbox").first().fill(CLEAN_TEXT);

    // 不选词库的基线分
    const score = page.getByTestId("score-value");
    await expect(score).toBeVisible({ timeout: 20_000 });
    const before = parseInt((await score.innerText()).replace(/\D/g, ""), 10);
    expect(Number.isFinite(before)).toBe(true);

    // 点词库 chip（工作台顶部，词库存在时才渲染）
    const chip = page.getByRole("button", { name, exact: true });
    await expect(chip).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");

    // 分数必须变（自定义词条把「复购率」算成套话 → cliche 维度抬升）
    await expect
      .poll(async () => parseInt((await score.innerText()).replace(/\D/g, ""), 10), {
        timeout: 20_000,
      })
      .toBeGreaterThan(before);

    // 收尾：删掉本条用例建的词库，避免污染其它用例的词库 chip 列表
    await request.delete(`/api/v1/lexicons/${lid}`);
  });

  test("选中态是可见的：chip 用实心样式区分", async ({ page, request }) => {
    const name = `e2e-样式-${Date.now()}`;
    const created = await request.post("/api/v1/lexicons", {
      data: { name, terms: [{ term: TERM, layer: "cliches" }] },
    });
    const lid = (await created.json()).id as string;

    await page.goto("/");
    const chip = page.getByRole("button", { name, exact: true });
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute("aria-pressed", "false");

    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    // 视觉上必须与未选态不同，否则用户不知道点没点上
    await expect(chip).not.toHaveCSS("border-style", "dashed");

    await request.delete(`/api/v1/lexicons/${lid}`);
  });
});
