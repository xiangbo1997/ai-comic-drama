import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  filmCommand,
  readOpening,
  submitFilm,
} from "@/services/director/tools/film";
export function GET(request: NextRequest) {
  return writingApi(
    request,
    (userId) =>
      readOpening(userId, request.nextUrl.searchParams.get("projectId") ?? ""),
    "storyboard"
  );
}
export function POST(request: NextRequest) {
  return writingApi(
    request,
    async (userId) =>
      submitFilm(userId, filmCommand.parse(await writingBody(request, 8192))),
    "storyboard"
  );
}
