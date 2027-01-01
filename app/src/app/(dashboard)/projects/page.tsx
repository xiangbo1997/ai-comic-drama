import { redirect } from "next/navigation";
import { videoPageHref } from "@/lib/video-page";

/** 项目列表已并入视频页左边的“以前单独做的”（文档 03）。 */
export default function ProjectsPage() {
  redirect(videoPageHref());
}
