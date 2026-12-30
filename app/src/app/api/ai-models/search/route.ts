import { after } from "next/server";
import {
  publicSearchConfig,
  searchSettings,
  searchVersion,
} from "@/lib/search-config";
import {
  beginSearchTest,
  deleteSearchConfig,
  readSearchConfig,
  runSearchTest,
  saveSearchConfig,
} from "@/services/ai/search-settings";
import { parseSearchRequest, searchRequest } from "./request";

export const maxDuration = 240;

export function GET() {
  return searchRequest(async (userId) => ({
    config: publicSearchConfig(await readSearchConfig(userId)),
  }));
}

export function PUT(request: Request) {
  return searchRequest(async (userId) => {
    const input = await parseSearchRequest(request, searchSettings);
    return {
      config: publicSearchConfig(await saveSearchConfig(userId, input)),
    };
  });
}

export function POST(request: Request) {
  return searchRequest(async (userId) => {
    const { updatedAt } = await parseSearchRequest(request, searchVersion);
    const pending = await beginSearchTest(userId, updatedAt);
    after(async () => {
      await runSearchTest(pending);
    });
    return { config: publicSearchConfig(pending) };
  });
}

export function DELETE(request: Request) {
  return searchRequest(async (userId) => {
    const { updatedAt } = await parseSearchRequest(request, searchVersion);
    await deleteSearchConfig(userId, updatedAt);
    return { config: null };
  });
}
