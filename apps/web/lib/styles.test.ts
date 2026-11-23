import { describe, expect, it } from "vitest";

import {
  STYLE_DESC_MAX,
  STYLE_NAME_MAX,
  STYLE_PROMPT_MAX,
  toStylePayload,
  validateStyleForm,
} from "./styles";

const valid = {
  name: "周报体",
  description: "结论先行，短句",
  prompt: "每段不超过三句，先给结论。",
};

describe("validateStyleForm", () => {
  it("接受合法输入", () => {
    expect(validateStyleForm(valid)).toBeNull();
  });

  it("名称不能为空或纯空白", () => {
    expect(validateStyleForm({ ...valid, name: "   " })).toBe("风格名称不能为空");
  });

  it("名称与描述受长度限制", () => {
    expect(validateStyleForm({ ...valid, name: "长".repeat(STYLE_NAME_MAX + 1) })).toContain(
      `${STYLE_NAME_MAX}`,
    );
    expect(
      validateStyleForm({ ...valid, description: "长".repeat(STYLE_DESC_MAX + 1) }),
    ).toContain(`${STYLE_DESC_MAX}`);
  });

  it("指令不能为空且受长度限制", () => {
    expect(validateStyleForm({ ...valid, prompt: "" })).toBe("风格指令不能为空");
    expect(
      validateStyleForm({ ...valid, prompt: "长".repeat(STYLE_PROMPT_MAX + 1) }),
    ).toContain(`${STYLE_PROMPT_MAX}`);
  });
});

describe("toStylePayload", () => {
  it("去首尾空白，空描述转 null", () => {
    expect(
      toStylePayload({ name: "  周报体 ", description: "  ", prompt: " 短句。 " }),
    ).toEqual({ name: "周报体", description: null, prompt: "短句。" });
  });

  it("保留非空描述并去掉空白", () => {
    expect(toStylePayload(valid)).toEqual({
      name: "周报体",
      description: "结论先行，短句",
      prompt: "每段不超过三句，先给结论。",
    });
  });
});
