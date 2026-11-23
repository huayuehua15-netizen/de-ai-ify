/**
 * 自定义风格表单：与后端 services/styles.py 的长度限制保持一致。
 * 校验放在前端只是为了少打一次 422；后端仍会再校验一遍。
 */

export interface StyleFormValues {
  name: string;
  description: string;
  prompt: string;
}

export const STYLE_NAME_MAX = 40;
export const STYLE_DESC_MAX = 200;
export const STYLE_PROMPT_MAX = 1000;

export function validateStyleForm(values: StyleFormValues): string | null {
  const name = values.name.trim();
  if (!name) return "风格名称不能为空";
  if (name.length > STYLE_NAME_MAX) return `风格名称最多 ${STYLE_NAME_MAX} 字`;

  if (values.description.trim().length > STYLE_DESC_MAX) {
    return `风格描述最多 ${STYLE_DESC_MAX} 字`;
  }

  const prompt = values.prompt.trim();
  if (!prompt) return "风格指令不能为空";
  if (prompt.length > STYLE_PROMPT_MAX) return `风格指令最多 ${STYLE_PROMPT_MAX} 字`;
  return null;
}

/** 提交前归一：去掉首尾空白；空描述转 null（后端据此清空）。 */
export function toStylePayload(values: StyleFormValues): {
  name: string;
  description: string | null;
  prompt: string;
} {
  const description = values.description.trim();
  return {
    name: values.name.trim(),
    description: description || null,
    prompt: values.prompt.trim(),
  };
}
