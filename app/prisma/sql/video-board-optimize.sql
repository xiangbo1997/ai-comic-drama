-- 优化回执独立保存，刷新只读取原操作，不重复调用模型。
CREATE TABLE IF NOT EXISTS "VideoBoardOptimization" (
  "userId" text NOT NULL REFERENCES "User"(id), "projectId" text NOT NULL REFERENCES "Project"(id),
  "operationId" text NOT NULL, "requestHash" text NOT NULL, status text NOT NULL,
  prompt text, error text, "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("userId","projectId","operationId")
);
