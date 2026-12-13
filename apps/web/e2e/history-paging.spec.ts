import { expect, test } from "@playwright/test";

/**
 * 历史页分页（`GET /history?limit&offset`）的端到端验证。
 *
 * 后端只给裸数组、没有 total，前端靠「这一页装满了没有」判断还有没有下一页；
 * 而「按 id 去重」「删一行不影响已翻到的后几页」这两条是纯前端逻辑，
 * 接口测试照不到。所以这里先用 API 直接灌数据，再上真页面翻页。
 *
 * 前置条件：`DEAIIFY_STORE=optin` 时才有 stored_text——但分页与原文无关
 * （never 模式也照样按 50 条一页翻），所以本用例在默认 never 下也能跑。
 */

/** 直接建一条历史：/rewrite 落库，用假上游必成功（不带 [[FAIL]] 标记） */
async function seedOne(request: import("@playwright/test").APIRequestContext, tag: string) {
  const res = await request.post("/api/v1/rewrite", {
    data: {
      // 长度刻意不同：列表页按 text_len 就能认出是哪一条
      text: `第${tag}条：${"补".repeat(tag.length)}在当今社会，人工智能技术正在快速发展。`,
      styles: ["natural"],
      store: false,
      gate: false,
    },
    timeout: 60_000,
  });
  return res.ok();
}

test.describe("历史分页", () => {
  test("首屏只拉一页，翻页能拿到更早的记录，且不重复", async ({ page, request }) => {
    // 先灌足 60 条：默认每页 50，必须能翻出第二页
    let seeded = 0;
    for (let i = 0; i < 60; i += 1) {
      if (await seedOne(request, `${i}-${"x".repeat(i % 5)}`)) seeded += 1;
    }
    test.skip(seeded < 55, `假上游未就绪，只灌进 ${seeded} 条`);

    await page.goto("/history");

    // 首屏：一页 50 条，且底部说明「已加载最近 N 条……还有更早的记录」
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(50, { timeout: 20_000 });
    await expect(page.getByText(/已加载最近 50 条记录，还有更早的记录未显示/)).toBeVisible();

    const more = page.getByRole("button", { name: /加载更多（已显示 \d+ 条）/ });
    await expect(more).toBeVisible();
    await expect(more).toContainText("已显示 50 条");

    // 记住第一行的时间戳，翻页后它必须还在原位（追加而不是替换）
    const firstBefore = await rows.first().innerText();

    await more.click();

    // 第二页来了：条数变多，且第一行没被换掉
    await expect
      .poll(async () => rows.count(), { timeout: 20_000 })
      .toBeGreaterThan(50);
    expect(await rows.first().innerText()).toBe(firstBefore);

    // 一行都不重复：id 不在可见文本里（时间/模型/字数会撞），所以读 `data-id`
    const ids = await rows.evaluateAll((els) => els.map((el) => el.getAttribute("data-id")));
    expect(ids.every((id) => typeof id === "string" && id.length > 0)).toBeTruthy();
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("删一行不会把已经翻到的后几页一起丢掉", async ({ page, request }) => {
    // 删除走 `window.confirm`；Playwright 默认**自动 dismiss**，不接管就永远返回 false、
    // 点了等于没点（表现为「条数一直不变」，很容易被误读成删除功能的 bug）
    page.on("dialog", (d) => void d.accept());

    let seeded = 0;
    for (let i = 0; i < 55; i += 1) {
      if (await seedOne(request, `del-${i}`)) seeded += 1;
    }
    test.skip(seeded < 52, `假上游未就绪，只灌进 ${seeded} 条`);

    await page.goto("/history");
    const rows = page.locator("tbody tr");
    await expect(rows).toHaveCount(50, { timeout: 20_000 });
    await page.getByRole("button", { name: /加载更多/ }).click();
    await expect.poll(async () => rows.count(), { timeout: 20_000 }).toBeGreaterThan(50);
    const before = await rows.count();

    // 删第一行：就地摘掉，条数 -1，其余顺序不变（不是整页重拉回到 50 条）
    const secondRowId = await rows.nth(1).getAttribute("data-id");
    await rows.first().getByRole("button", { name: "删除" }).click();
    await expect.poll(async () => rows.count(), { timeout: 15_000 }).toBe(before - 1);
    expect(await rows.first().getAttribute("data-id")).toBe(secondRowId);
  });

  test("offset 越界返回空数组，而不是报错或重复最后一页", async ({ request }) => {
    const res = await request.get("/api/v1/history?limit=50&offset=100000");
    expect(res.ok()).toBeTruthy();
    expect(await res.json()).toEqual([]);
  });
});
