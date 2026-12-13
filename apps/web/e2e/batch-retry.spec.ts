import { expect, test } from "@playwright/test";

import { ensureFakeProvider } from "./helpers";

/**
 * 批量页「重试失败条目」的端到端验证（`POST /batch/{job_id}/retry`）。
 *
 * 为什么必须真的点一遍：接口层早有 6 例（`test_api_batch.py`：三种 409 +
 * 成功后失败项清空 + 成功项不被重跑），但「按钮什么时候出现、点完进度是不是
 * 真的复位、成功的那条会不会被顺手重跑一遍」只有真页面能验——那三件事全都
 * 取决于前端拿到的 `status` / `failed` 计数与轮询的配合。
 *
 * 失败怎么造：假上游读到请求体里有 `[[FAIL]]` 就回 500（见
 * `.github/scripts/fake_upstream.py`），这是它留给错误态的专用开关。
 */

/** 一条必失败 + 一条必成功：这样重试按钮才有非零的失败数 */
const FAIL_SEGMENT = "这段会让上游报错[[FAIL]]，用它来验证重试。";
const OK_SEGMENT = "仓库那批货周三到，先别急着下单。";
const RAW = `${FAIL_SEGMENT}\n\n---\n\n${OK_SEGMENT}`;

test.describe("批量重试：只重跑失败的那些", () => {
  test.beforeEach(async ({ request }) => {
    const ok = await ensureFakeProvider(request);
    test.skip(!ok, "假上游或后端没起来（见 e2e/helpers.ts）");
  });

  test("跑完出现「重试失败的 1 段」，点了只重跑那一条", async ({ page }) => {
    await page.goto("/batch");
    await page.getByPlaceholder(/第一段/).fill(RAW);
    await expect(page.getByText(/已解析/)).toContainText("2");

    await page.getByRole("button", { name: "开始改写 2 段" }).click();

    // 跑完的标志：重试按钮出现（失败条目是它的前置条件）
    const retry = page.getByRole("button", { name: /重试失败的 \d+ 段/ });
    await expect(retry).toBeVisible({ timeout: 60_000 });
    // 恰好 1 段失败——说明 [[FAIL]] 真的只打中第一条，另一条是干净的
    await expect(retry).toContainText("重试失败的 1 段");

    // 成功那条已有正文可导出，失败那条没有：导出计数是 1
    await expect(page.getByRole("button", { name: "复制全部（1 段）" })).toBeVisible();

    await retry.click();

    // 轻提示说明「只重跑这些，成功的保持原样」——这是本功能的产品承诺
    await expect(page.getByRole("status")).toContainText("已重新提交 1 段失败条目");
    await expect(page.getByRole("status")).toContainText("成功的保持原样");

    // 重试必然再失败一次（上游依旧 500），按钮回到同样的位置；
    // 关键是第二轮仍然只报 1 段失败，成功的那条没有被重跑成第二份结果
    await expect(page.getByRole("button", { name: /重试失败的 \d+ 段/ })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByRole("button", { name: "复制全部（1 段）" })).toBeVisible();
  });

  test("任务详情接口在重试后不会出现「失败 3 条 + 进度 100%」", async ({ page, request }) => {
    // 这条钉住 `routers/batch.py` 的 `_effective_status` / 现算计数：
    // 重试把失败条目复位成 pending，而 job.status 还停在上一轮的 failed，
    // 照 DB 直出会得到「失败 N 条、进度 100%」这种自相矛盾的响应。
    await page.goto("/batch");
    await page.getByPlaceholder(/第一段/).fill(RAW);
    await page.getByRole("button", { name: "开始改写 2 段" }).click();

    const retry = page.getByRole("button", { name: /重试失败的 \d+ 段/ });
    await expect(retry).toBeVisible({ timeout: 60_000 });
    await retry.click();

    const jobId = /[?&]job=([0-9a-f]{32})/.exec(page.url())?.[1];
    expect(jobId, "创建任务后 URL 里应该有 job_id").toBeTruthy();

    const res = await request.get(`/api/v1/batch/${jobId}`);
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as {
      status: string;
      done: number;
      failed: number;
      pending: number;
      progress: number;
    };
    // 三种计数之和等于总数、且状态不会在「还有 pending」时自称已结束
    if (body.pending > 0) expect(body.status).toBe("running");
    expect(body.done + body.failed + body.pending).toBe(2);
  });
});
