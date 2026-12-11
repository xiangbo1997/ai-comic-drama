import { runJimengCommand } from "../src/services/ai/providers/jimeng-cli-command";

// 只读检查，不创建画布、不提交生成、不输出凭据或账号标识。
async function main() {
  const status = await runJimengCommand(["status", "-j"]);
  if (status.data.logged_in !== true)
    throw new Error("请先执行 jimeng-novel login 完成官方授权。");
  const catalog = await runJimengCommand([
    "model",
    "list",
    "--type",
    "video",
    "--team-id",
    "0",
    "-j",
  ]);
  if (!Array.isArray(catalog.data.models) || !catalog.data.models.length)
    throw new Error("即梦视频模型目录为空，请核对账号权限。");
  const models = catalog.data.models.map((model) => {
    const item = model as { modelId?: string; name?: string };
    return { id: item.modelId, name: item.name };
  });
  process.stdout.write(
    JSON.stringify(
      { loggedIn: true, models, generationVerified: false },
      null,
      2
    ) + "\n"
  );
}
main().catch((error) => {
  process.stderr.write(
    (error instanceof Error ? error.message : "即梦检查失败") + "\n"
  );
  process.exitCode = 1;
});
