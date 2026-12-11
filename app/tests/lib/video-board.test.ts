import { describe, expect, it } from "vitest";
import {
  emptyVideoBoardDocument,
  videoBoardDocumentSchema,
  videoBoardSaveSchema,
} from "@/lib/video-board";

const card = (id: string) => ({
  id,
  title: "宴会厅",
  prompt: "林秀兰@林秀兰-1围裙立主桌边",
  references: [],
  duration: 8,
  aspectRatio: "9:16",
  sourceSceneIds: [],
});

describe("video board document boundary", () => {
  it("preserves complete prompt text and accepts unresolved references as drafts", () => {
    const input = { ...emptyVideoBoardDocument(), cards: [card("c1")] };
    expect(videoBoardDocumentSchema.parse(input).cards[0].prompt).toBe(
      input.cards[0].prompt
    );
  });
  it("rejects duplicated card ids and cyclic predecessor relationships", () => {
    expect(
      videoBoardDocumentSchema.safeParse({
        ...emptyVideoBoardDocument(),
        cards: [card("c1"), card("c1")],
      }).success
    ).toBe(false);
    expect(
      videoBoardDocumentSchema.safeParse({
        ...emptyVideoBoardDocument(),
        cards: [
          { ...card("a"), predecessorCardId: "b" },
          { ...card("b"), predecessorCardId: "a" },
        ],
      }).success
    ).toBe(false);
  });
  it("rejects alias ambiguity and forged unknown request properties", () => {
    const ref = { id: "r", type: "image", alias: "@林秀兰-1", name: "林秀兰" };
    expect(
      videoBoardDocumentSchema.safeParse({
        ...emptyVideoBoardDocument(),
        cards: [{ ...card("a"), references: [ref, { ...ref, id: "other" }] }],
      }).success
    ).toBe(false);
    expect(
      videoBoardSaveSchema.safeParse({
        operationId: "op",
        expectedVersion: 0,
        document: emptyVideoBoardDocument(),
        userId: "victim",
      }).success
    ).toBe(false);
  });
  it("only accepts start image from this card's image references", () => {
    expect(
      videoBoardDocumentSchema.safeParse({
        ...emptyVideoBoardDocument(),
        cards: [{ ...card("a"), startImageReferenceId: "foreign" }],
      }).success
    ).toBe(false);
  });
});
