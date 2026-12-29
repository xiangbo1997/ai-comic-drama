import * as episodeAssets from "@/app/api/assets/episode-list/route";
import { fork } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { chromium } from "playwright-core";
import { NextRequest } from "next/server";
import * as conversation from "@/app/api/creation-agent/conversation/route";
import * as screenplay from "@/app/api/screenplays/[...path]/route";

// 浏览器使用真实 HTTP、路由、事务与工作线程，登录会话和模型由测试提供。
export async function browserSession() {
  const server = createServer(async (req, res) => {
    try {
      const data: Buffer[] = [];
      for await (const chunk of req) data.push(chunk);
      const url = new URL(req.url!, "http://127.0.0.1:4318");
      const method = req.method!;
      const request = new NextRequest(url, {
        method,
        headers: req.headers as Record<string, string>,
        body: data.length ? Buffer.concat(data).toString() : undefined,
      });
      const response =
        url.pathname === "/api/assets/episode-list"
          ? await episodeAssets[method as "GET" | "POST"](request)
          : url.pathname === "/api/creation-agent/conversation" &&
              ["GET", "POST", "PATCH"].includes(method)
            ? await conversation[method as "GET" | "POST" | "PATCH"](request)
            : url.pathname.startsWith("/api/screenplays/") && method === "GET"
              ? await screenplay.GET(request, {
                  params: Promise.resolve({
                    path: url.pathname.split("/").slice(3),
                  }),
                })
              : new Response(null, { status: 404 });
      res.writeHead(
        response.status,
        Object.fromEntries(response.headers.entries())
      );
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.writeHead(500);
      res.end(String(e));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const child = fork("e2e/components/server.mjs", [], {
    execArgv: [],
    env: {
      ...process.env,
      TEST_HTTP_PORT: String((server.address() as { port: number }).port),
    },
  });
  const cleanup = () => {
    child.kill();
    server.close();
    server.closeAllConnections();
  };
  try {
    await Promise.race([
      once(child, "message"),
      once(child, "exit").then(() => {
        throw Error("组件服务未启动");
      }),
    ]);
    const browser = await chromium.launch();
    return {
      origin: "http://127.0.0.1:4318",
      browser,
      close: async () => {
        await browser.close();
        cleanup();
      },
    };
  } catch (e) {
    cleanup();
    throw e;
  }
}
