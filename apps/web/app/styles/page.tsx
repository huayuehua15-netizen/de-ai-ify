import type { Metadata } from "next";

import { StylesPage } from "@/components/styles-page";

export const metadata: Metadata = {
  title: "风格管理",
  description: "创建自定义改写风格：一段注入 system prompt 的风格指令。",
};

export default function Styles() {
  return <StylesPage />;
}
