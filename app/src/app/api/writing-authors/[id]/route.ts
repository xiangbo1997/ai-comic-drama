import { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  saveWritingAuthor,
  deleteWritingAuthor,
} from "@/services/screenplay/store";
type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: NextRequest, ctx: Context) {
  return writingApi(request, async (user) =>
    saveWritingAuthor(user, {
      ...z
        .object({
          name: z.string().trim().min(1).max(100),
          profile: z.string().trim().min(1).max(12000),
          expectedVersion: z.number().int().positive(),
        })
        .parse(await writingBody(request)),
      id: (await ctx.params).id,
    })
  );
}
export async function DELETE(request: NextRequest, ctx: Context) {
  return writingApi(request, async (user) =>
    deleteWritingAuthor(user, (await ctx.params).id)
  );
}
