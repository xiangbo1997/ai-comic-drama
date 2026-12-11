import { readProviderFrameGrant } from "@/services/assets/provider-frame-grant";

const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const frame = await readProviderFrameGrant(
    (await params).token,
    request.method === "HEAD"
  );
  return frame
    ? new Response(frame.bytes, {
        headers: {
          ...headers,
          "Content-Type": "image/jpeg",
          "Content-Length": String(frame.size),
        },
      })
    : new Response(null, { status: 404, headers });
}

export const HEAD = GET;
