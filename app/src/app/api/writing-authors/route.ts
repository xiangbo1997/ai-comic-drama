import { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  listWritingAuthors,
  saveWritingAuthor,
} from "@/services/screenplay/store";
export async function GET(request: NextRequest) {
  return writingApi(request, (user) => listWritingAuthors(user));
}
export async function POST(request: NextRequest) {
  return writingApi(request, async (user) =>
    saveWritingAuthor(
      user,
      z
        .object({
          name: z.string().trim().min(1).max(100),
          profile: z.string().trim().min(1).max(12000),
        })
        .parse(await writingBody(request))
    )
  );
}
