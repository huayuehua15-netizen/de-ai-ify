/**
 * 剪贴板与文件下载（供工作台与批量页共用）。
 *
 * 为什么单独成文件：这两件事在批量页已经实现过一遍（工作台一直没有复制入口，
 * 抄一段改写稿只能手动框选）。复制/下载都属于「绕过 React 的浏览器动作」，
 * 逻辑与任何页面无关，抽出来才能被两处复用、也才能被单测以外的路径审查。
 *
 * 隐私前提：这里的文本只在本机浏览器内流转，不发任何请求。
 */

/**
 * 复制到剪贴板。
 *
 * 优先 `navigator.clipboard`，但它在**非安全上下文**（明文 http 且非 localhost）
 * 下是 undefined——自建部署常是 `http://192.168.x.x:3000`，直接用会静默失败。
 * 所以补一条 `execCommand("copy")` 的兜底路径；两条都失败时返回 false，
 * 由调用方提示「改用导出文件」。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 权限被拒也走兜底
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** 触发一次浏览器下载（Blob + 临时 `<a>`，用完延后回收 URL）。 */
export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 立刻 revoke 会让部分浏览器取消下载，延后一拍
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
