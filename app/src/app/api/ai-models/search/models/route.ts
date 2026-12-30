import { searchGateway } from "@/lib/search-config";
import { listSearchModels } from "@/services/ai/search-settings";
import { parseSearchRequest, searchRequest } from "../request";

export function POST(request: Request) {
  return searchRequest(async (userId) => {
    const input = await parseSearchRequest(request, searchGateway);
    return { models: await listSearchModels(userId, input) };
  });
}
