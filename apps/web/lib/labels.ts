/**
 * 跨页面共享的枚举/ID 中文展示映射。
 *
 * 历史记录与批量任务里存的是风格 id（内置英文 id 或自定义 32 位 hex）
 * 与闸门状态码（pass/weak/fail/off），直接渲染会出现 `natural`、
 * 一串 hex 或英文 `闸门 pass`，这里统一收敛为可读中文。
 */

import type { GateStatus } from "./types";

const BUILTIN_STYLE_NAMES: Record<string, string> = {
  natural: "自然口语",
  concise: "简洁直接",
  academic: "学术克制",
  business: "商务简报",
  social: "社交媒体",
};

/**
 * 风格展示名：优先用当前 `fetchStyles` 拉到的列表（覆盖用户改名后的自定义风格），
 * 找不到时回落内置中文名；若是未知自定义 id（例如风格后来被删了），截断避免整串 hex 撑爆表格。
 */
export function styleDisplayLabel(
  id: string,
  styles?: Array<{ id: string; name: string }> | null,
): string {
  const found = styles?.find((s) => s.id === id)?.name;
  if (found) return found;
  if (BUILTIN_STYLE_NAMES[id]) return BUILTIN_STYLE_NAMES[id];
  if (/^[0-9a-f]{32}$/i.test(id)) return `已删除风格（${id.slice(0, 6)}）`;
  return id || "—";
}

export const GATE_LABEL: Record<GateStatus, string> = {
  pass: "通过",
  weak: "弱通过",
  fail: "未通过",
  off: "未校验",
};

export function gateLabel(gate: string | null | undefined): string | null {
  if (!gate || gate === "off") return null;
  return GATE_LABEL[(gate as GateStatus) in GATE_LABEL ? (gate as GateStatus) : "off"];
}

/** 反向维度的悬浮说明：讲清“分高代表什么缺失”，避免把分高误读成好信号多 */
export const INVERTED_DIM_HINT: Record<string, string> = {
  personal: "反向计分（分越高越缺人味）：人称、口语、问句和短句越少，这项扣分越多",
  vagueness: "反向计分（分越高越空泛）：数字、专名、引文等具体信息越少，空泛词越多，分越高",
};
