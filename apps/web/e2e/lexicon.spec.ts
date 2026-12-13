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

/**
 * 内置词库只读浏览（docs §10.1）。
 *
 * 之前这里只有一个「共 961 条」的数字加一个手输框——用户想停用某条，
 * 得先记住它的确切写法。清单出来之后，从页面上点开就能核对。
 */
test.describe("内置词库只读浏览", () => {
  test("能展开清单，按层与关键词筛选，并能从清单里停用/恢复", async ({ page, request }) => {
    // 前置：确保要操作的那条没被别的用例停用（停用是全库共享状态）
    await request.put("/api/v1/lexicons/builtin/disabled", {
      data: { terms: ["综上所述"], disabled: false },
    });

    await page.goto("/lexicon");
    // 锚点用 data-testid：按钮文案会随展开状态在「浏览词条清单」/「收起词条清单」
    // 之间切换，用文字定位在点过之后就再也匹配不上了。
    const toggle = page.getByTestId("builtin-browse-toggle");
    await expect(toggle).toBeVisible({ timeout: 20_000 });

    // 清单默认收起：不点就不该有词条正文占地方
    await expect(page.getByTestId("builtin-group-cliches:zh")).toHaveCount(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // 层分片按 layer 给，点「套话短语」后该组自动展开。
    // 用 testid 而不是文字：层筛选 chip 与分组头都叫「套话短语」，文字会撞两处。
    await page.getByTestId("builtin-layer-cliches").click();
    await page.getByTestId("builtin-group-cliches:zh").click();
    await expect(page.getByText("综上所述", { exact: true })).toBeVisible();

    // 关键词筛选：留下的必须真的含关键词
    await page.getByLabel("筛选内置词条").fill("综上");
    await expect(page.getByText("综上所述", { exact: true })).toBeVisible();

    // 从面板下方的手输框停用这个词：清单里对应 chip 应该划掉
    await page.getByPlaceholder("输入要停用的词").fill("综上所述");
    await page.getByRole("button", { name: "停用", exact: true }).click();
    await expect(page.getByRole("button", { name: "综上所述 ✕" })).toBeVisible();

    // 点已停用 chip 恢复
    await page.getByRole("button", { name: "综上所述 ✕" }).click();
    await expect(page.getByRole("button", { name: "综上所述 ✕" })).toHaveCount(0);
  });
});
