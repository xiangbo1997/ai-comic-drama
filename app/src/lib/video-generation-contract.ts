import { z } from "zod";

const id = z.string().trim().min(1).max(160);

/**
 * 导演原镜、生成任务和候选回执的持久化关联。三个编号保持独立，一个任务
 * 可以覆盖多个镜头，一个镜头也可以被多个任务重试。
 */
export const generationBindingSchema = z
  .object({
    shotIds: z.array(id).min(1).max(150),
    taskId: id,
    candidateId: id,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Set(value.shotIds).size !== value.shotIds.length)
      ctx.addIssue({
        code: "custom",
        path: ["shotIds"],
        message: "同一绑定内的 shot_id 不能重复",
      });
    if (value.taskId === value.candidateId)
      ctx.addIssue({
        code: "custom",
        path: ["taskId"],
        message: "task_id 和 candidate_id 必须保持独立",
      });
  });
export type GenerationBinding = z.infer<typeof generationBindingSchema>;

export type GenerationBindingIssue = {
  status: "PENDING" | "FAIL";
  field: "shotIds" | "taskId" | "candidateId";
  message: string;
};

/**
 * 校验回执投影，不假定镜头与任务一对一。保持纯函数，服务端预检和离线回放
 * 都可以复用。
 */
export function validateGenerationBindings(
  input: readonly unknown[]
): GenerationBindingIssue[] {
  const issues: GenerationBindingIssue[] = [];
  const candidates = new Map<string, string>();
  for (const [index, value] of input.entries()) {
    const parsed = generationBindingSchema.safeParse(value);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const path = first?.path[0];
      const field =
        path === "taskId" || path === "candidateId" || path === "shotIds"
          ? path
          : "shotIds";
      issues.push({
        status: "FAIL",
        field,
        message: `第 ${index + 1} 条生成绑定无效：${first?.message ?? "字段类型错误"}`,
      });
      continue;
    }
    const binding = parsed.data;
    const owner = candidates.get(binding.candidateId);
    if (owner && owner !== binding.taskId)
      issues.push({
        status: "FAIL",
        field: "candidateId",
        message: `${binding.candidateId} 已归属于 ${owner}，不能再挂到 ${binding.taskId}。`,
      });
    else candidates.set(binding.candidateId, binding.taskId);
  }
  return issues;
}
