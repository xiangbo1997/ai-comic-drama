# 统计：改一次节拍的输入由哪些部分组成

这份文件给服务器上的 AI 看。请只读查询，把结果表发给 Alice。

## 规则

- 只执行下面这一条查询。不改数据、不改代码、不重启服务、不触发写作任务。
- 查询只返回名称和长度，不返回剧本内容。不要另外贴剧本、密钥、密码、邮箱或原始日志。
- 仓库目前是公开的，**不要把结果提交到这里**，直接发给 Alice。

## 查询

项目目录：`/software/ai-comic-drama/app`，用 `.env.local` 里的 `DATABASE_URL` 执行。

```sql
WITH w AS (
  SELECT * FROM "WritingWorkspace"
  WHERE title LIKE '%米缸里的红袋%' AND "deletedAt" IS NULL
), r AS (
  SELECT a.kind, a."unitKey", a.stale, v.id, v.text, v.content
  FROM "WritingArtifact" a
  JOIN w ON w.id = a."workspaceId"
  JOIN "WritingRevision" v ON v.id = a."currentRevisionId"
), p AS (
  SELECT DISTINCT ON (r.id) r.kind, r."unitKey", v.report
  FROM r JOIN "WritingReview" v ON v."revisionId" = r.id
  ORDER BY r.id, v."createdAt" DESC
)
SELECT '稿件' AS part, kind || CASE WHEN stale THEN '（过时）' ELSE '' END AS name,
       length(text) AS text_chars, length(content::text) AS json_chars FROM r
UNION ALL
SELECT '审核 ' || p.kind, e.key, NULL, length(e.value::text)
  FROM p, jsonb_each(p.report) e
UNION ALL
SELECT '设置', e.key, NULL, length(e.value::text) FROM w, jsonb_each(w.settings) e
UNION ALL
SELECT '作者风格', '', NULL, length(w."authorSnapshot"::text) FROM w
UNION ALL
SELECT '参考资料', f.purpose, length(f.text), jsonb_array_length(f.blocks)
  FROM "WritingReference" f JOIN w ON w.id = f."workspaceId" WHERE f."deletedAt" IS NULL
UNION ALL
SELECT '最近改节拍任务', e.key, NULL, length(e.value::text)
  FROM (SELECT j.snapshot FROM "WritingJob" j JOIN w ON w.id = j."workspaceId"
        WHERE j.action = 'revise' AND j."artifactKind" = 'beats'
        ORDER BY j."createdAt" DESC LIMIT 1) j, jsonb_each(j.snapshot) e
ORDER BY 1, 4 DESC NULLS LAST;
```

`text_chars` 是文字版字数，`json_chars` 是结构版字数。参考资料一行的 `json_chars` 是分段数。

另外请写明：最近一次节拍改稿第 1 次调用的输入 token 数。如果已经不是 51806，写新的数字。
