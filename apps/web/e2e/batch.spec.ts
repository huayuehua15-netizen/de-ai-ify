import { expect, test } from "@playwright/test";

import { ensureFakeProvider } from "./helpers";

/**
 * 批量改写（docs §6.5、§10.1 的 /batch）的端到端验证。
 *
 * 这条链路的其它部分早有覆盖（`test_api_batch.py` 14 例打在 API 层，
 * `batch-split.test.ts` / `batch-export.test.ts` 测纯函数），但**页面本身**
 * 在 e2e 里一直只有 `smoke.spec.ts` 的「页面可达」一条：
 * 提交 → 轮询 → 逐条结果 → 拿回正文，整条路径从没被真正点过。
 *
 * 这里断言的是用户能看见的四件事：
 *   1. 点「开始改写」后任务真的跑完，逐条给出分数变化；
 *   2. 跑完能拿到正文（新增的复制/导出），而不是只有一堆分数；
 *   3. job_id 写进 URL，刷新后进度还在（docs §6.5「页面刷新不丢进度」）；
 *   4. 正文只在进程内存——这条由 `privacy.spec.ts` 从 DB 侧验证，此处不重复。
 */

/**
 * 两段典型 AI 味文本：套话/连接词密度高、字数比接近假上游输出长度。
 * 注意：不要换成极短句（如「这条路走通了」），假上游改写后字数比超 1.6 闸门直接 fail，
 * 分数反而从 18 涨到 28。
 */
const SEGMENT_A =
  "总而言之，综上所述，我们必须进一步统一思想，切实提高认识，扎实推进各项工作，为实现高质量发展贡献力量。";
const SEGMENT_B =
  "在当今社会，人工智能技术正在快速发展。首先，它提升了效率；其次，它降低了成本。综上所述，它具有重要意义。";
const RAW = `${SEGMENT_A}\n\n---\n\n${SEGMENT_B}`;

test.describe("批量改写全链路", () => {
  test.beforeEach(async ({ request }) => {
    const ok = await ensureFakeProvider(request);
    test.skip(!ok, "假上游或后端没起来（见 e2e/helpers.ts）");
  });

  test("提交两段 → 跑完 → 逐条有分数与正文 → 可以导出", async ({ page }) => {
    await page.goto("/batch");

    // 输入：占位符是页面自己的提示语，比选 textarea 索引稳
    await page.getByPlaceholder(/第一段/).fill(RAW);
    // 解析计数是同步的，等它变成 2 再提交
    await expect(page.getByText(/已解析/)).toContainText("2");

    await page.getByRole("button", { name: "开始改写 2 段" }).click();

    // 跑完的标志：能导出的正文有 2 段（失败或丢正文时这个数字会变小）
    const copyAll = page.getByRole("button", { name: "复制全部（2 段）" });
    await expect(copyAll).toBeVisible({ timeout: 60_000 });

    // 逐条都给出了 AI 味变化，且改写后更低（假上游故意回人写风格）
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(2);
    for (let i = 0; i < 2; i += 1) {
      const cell = rows.nth(i);
      await expect(cell).toContainText("完成");
      await expect(cell).toContainText("→");
      // 真正断言分数下降：括号内必须是负数 Δ（此前正则 [（(]\d+[）)] 在 18→28 涨分时也照样放行）
      await expect(cell).toContainText(/[（(]-\d+[）)]/);
    }

    // 正文是真的回来了，不是「服务重启后正文不保留」那行占位
    await expect(rows.first()).toContainText("展开全文");
    await expect(page.getByText(/服务重启后正文不保留/)).toHaveCount(0);

    // 导出：文件名带 job 前缀与日期，内容是拼装好的纯文本
    const download = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "导出 .txt" }).click(),
    ]).then(([d]) => d);
    expect(download.suggestedFilename()).toMatch(/^批量改写-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.txt$/);
    await expect(page.getByRole("status")).toContainText("已导出 2 段");
  });

  test("刷新页面后进度还在：job_id 写进了 URL", async ({ page }) => {
    await page.goto("/batch");
    await page.getByPlaceholder(/第一段/).fill(RAW);
    await page.getByRole("button", { name: "开始改写 2 段" }).click();

    await expect(page.getByRole("button", { name: "复制全部（2 段）" })).toBeVisible({
      timeout: 60_000,
    });
    const url = page.url();
    expect(url).toMatch(/[?&]job=[0-9a-f]{32}/);

    // 直接重新加载这个带 job 的 URL（模拟关掉标签页再回来）
    await page.reload();
    await expect(page.getByRole("button", { name: "复制全部（2 段）" })).toBeVisible({
      timeout: 30_000,
    });
    // 并且不是从「输入面板」重新开始的空态
    await expect(page.getByPlaceholder(/第一段/)).toHaveCount(0);
  });

  test("单条复制给出轻提示，不占用错误位", async ({ page, context }) => {
    // 剪贴板权限：Chromium 下 `navigator.clipboard` 需要显式授权
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.goto("/batch");
    await page.getByPlaceholder(/第一段/).fill(RAW);
    await page.getByRole("button", { name: "开始改写 2 段" }).click();
    await expect(page.getByRole("button", { name: "复制全部（2 段）" })).toBeVisible({
      timeout: 60_000,
    });

    await page.locator("tbody tr").first().getByRole("button", { name: "复制" }).click();
    await expect(page.getByRole("status")).toContainText("已复制第 1 段");
    // 轻提示是绿色的 status，不是红色错误条
    await expect(page.locator("[class*='rose-50']")).toHaveCount(0);
  });

  test("单条超字数上限时列表标红并拦住提交（不发请求）", async ({ page }) => {
    // 后端是按条校验的：只要有一条超上限，整批直接 400，界面上只剩「第 N 条超了」。
    // 所以前端要在点按钮之前就把这条路径堵住（lib/draft-limits.ts）。
    const tooLong = "啊".repeat(20_001); // 默认 DEAIIFY_MAX_TEXT_CHARS = 20000

    await page.goto("/batch");
    await page.getByPlaceholder(/第一段/).fill(tooLong);

    // 列表里直接标明是哪条、超了哪个上限（这行文案在两处出现：列表项与按钮旁的提示）
    await expect(page.getByText(/超过单条 20,000 字上限/).first()).toBeVisible();

    const submit = page.getByRole("button", { name: /开始改写 1 段/ });
    await expect(submit).toBeDisabled();
    // 拦截文案指明「第 1 条」，而不是让用户自己数
    await expect(page.getByText(/第 1 条 20,001 字/)).toBeVisible();

    // 拆短之后立刻恢复可提交
    await page.getByPlaceholder(/第一段/).fill(SEGMENT_A);
    await expect(submit).toBeEnabled();
  });
});
