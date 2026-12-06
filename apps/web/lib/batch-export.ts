/**
 * 批量结果的导出（纯函数，便于单测；不依赖 React / DOM）。
 *
 * 为什么需要它：批量页跑完 8 段改写后，原来只能一段段手抄——`JobPanel`
 * 只有「展开全文 / 收起」。而批量正好是「一次几十段」的场景，拿不走结果
 * 等于白跑。这里把「哪些条目能导出」和「导出成什么文本」定成纯函数，
 * 组件只负责触发复制/下载。
 *
 * 隐私前提：正文只存在于服务进程内存（docs §6.5）。服务重启后
 * `item.text` 为 null，导出会**如实少几段**并在头部写明，而不是补空行。
 */

import type { BatchItemOut, BatchJobOut } from "@/lib/types";

/** 一条可导出的结果（已经过滤掉没有正文的条目） */
export interface ExportedItem {
  /** 原任务里的下标（0 起），导出时展示为 index + 1 */
  index: number;
  title: string;
  text: string;
  scoreBefore: number | null;
  scoreAfter: number | null;
  delta: number | null;
  gate: string | null;
}

/** 只保留成功且正文仍在内存里的条目，按原顺序。 */
export function exportableItems(job: BatchJobOut): ExportedItem[] {
  return job.items
    .filter((it): it is BatchItemOut & { text: string } => typeof it.text === "string" && it.text !== "")
    .map((it) => ({
      index: it.index,
      title: it.title || `第 ${it.index + 1} 段`,
      text: it.text,
      scoreBefore: it.score_before,
      scoreAfter: it.score_after,
      delta: it.delta,
      gate: it.gate,
    }));
}

const RULE = "=".repeat(50);
const SUB_RULE = "-".repeat(50);

function scoreLine(it: ExportedItem): string | null {
  if (it.scoreBefore === null || it.scoreAfter === null) return null;
  const delta = it.delta === null ? "" : `（${it.delta > 0 ? "+" : ""}${it.delta}）`;
  const gate = it.gate && it.gate !== "off" ? `   闸门 ${it.gate}` : "";
  return `AI 味 ${it.scoreBefore} → ${it.scoreAfter}${delta}${gate}`;
}

/**
 * 拼成一份可直接粘贴进文档的纯文本。
 *
 * 条目之间用 50 个 `=` 分隔，标题行下面用 50 个 `-`——粘进 Markdown 里
 * 依然是合法分隔线，粘进纯文本编辑器也能一眼看出边界。
 */
export function buildBundle(job: BatchJobOut, now: Date = new Date()): string {
  const items = exportableItems(job);
  const missing = job.items.length - items.length;
  const head = [
    "批量改写结果",
    `任务 ${job.job_id.slice(0, 8)} · 风格 ${job.style} · 模型 ${job.model || "默认"}`,
    `导出时间 ${now.toISOString().replace(".000Z", "Z")}`,
    `共 ${job.items.length} 段，导出 ${items.length} 段` +
      (missing > 0 ? `（${missing} 段没有正文：服务重启后不保留，见隐私设计）` : ""),
  ].join("\n");

  if (items.length === 0) {
    return `${head}\n\n${RULE}\n没有可导出的正文。\n`;
  }

  const body = items
    .map((it) => {
      const lines = [`[${it.index + 1}] ${it.title}`, SUB_RULE];
      const s = scoreLine(it);
      if (s) lines.push(s);
      lines.push("", it.text.trim());
      return lines.join("\n");
    })
    .join(`\n\n${RULE}\n\n`);

  return `${head}\n\n${RULE}\n\n${body}\n`;
}

/** 文件名里不能出现的字符（Windows 最严，按它来）。 */
export function safeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    // Windows 不允许文件名以空格或点结尾
    .replace(/[. ]+$/, "");
  return cleaned.slice(0, 60) || "批量改写结果";
}

/** 下载文件名：`批量改写-<job 前 8 位>-<日期>.txt` */
export function bundleFileName(job: BatchJobOut, now: Date = new Date()): string {
  const date = now.toISOString().slice(0, 10);
  return safeFileName(`批量改写-${job.job_id.slice(0, 8)}-${date}`) + ".txt";
}
