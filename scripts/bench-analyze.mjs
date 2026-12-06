#!/usr/bin/env node
// 性能基准（docs/DEVELOPMENT.md §5.7）：1 万字中文 analyze 的目标是 < 100ms。
//
// 设计取舍：CI 里**不做硬门禁**（runner 抖动会让它时红时绿），只在本机手工跑，
// 用来看改动有没有把热路径弄慢一个数量级。跑法：
//
//   pnpm bench:api
//
// 输出每次的耗时与中位数；超过 100ms 会标红但仍然 exit 0（除非加 --strict）。

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const apiDir = join(repo, "apps", "api");
const py =
  process.platform === "win32"
    ? join(apiDir, ".venv", "Scripts", "python.exe")
    : join(apiDir, ".venv", "bin", "python");

if (!existsSync(py)) {
  console.error(`找不到 venv python：${py}\n先在 apps/api 里跑一次 uv sync。`);
  process.exit(2);
}

const script = `
import json, statistics, time
from deaiify.engine import analyze

# 1 万字中文：分句规整、含套话，贴近真实输入（不是纯重复填充）
unit = "综上所述，我们可以看到这个方案在多方面都具有显著优势。首先，团队通过深入调研明确了方向；其次，执行过程保持了良好节奏。此外，数据表现也印证了判断。"
text = (unit * (10000 // len(unit) + 1))[:10000]
assert len(text) == 10000, len(text)

analyze(text)  # 预热：避免把首次 import / 词库编译算进基准
samples = []
for _ in range(7):
    t0 = time.perf_counter()
    analyze(text)
    samples.append((time.perf_counter() - t0) * 1000)

print(json.dumps({
    "chars": len(text),
    "min_ms": round(min(samples), 1),
    "median_ms": round(statistics.median(samples), 1),
    "max_ms": round(max(samples), 1),
}))
`;

const raw = execFileSync(py, ["-c", script], {
  cwd: apiDir,
  encoding: "utf8",
  env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONPATH: join(apiDir, "src") },
});
const out = JSON.parse(raw.trim().split("\n").pop());

const budget = 100;
const over = out.median_ms >= budget;
const color = over ? "\x1b[31m" : "\x1b[32m";
const reset = "\x1b[0m";
console.log(`== analyze 性能基准（${out.chars} 字）==`);
console.log(`  min    ${out.min_ms} ms`);
console.log(`  median ${color}${out.median_ms} ms${reset}  (预算 ${budget} ms)`);
console.log(`  max    ${out.max_ms} ms`);
if (over) {
  console.log(`\n${color}中位数超过 ${budget} ms 预算${reset}（§5.7）`);
  if (process.argv.includes("--strict")) process.exit(1);
}
