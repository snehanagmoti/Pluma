import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useState } from "react";

vi.mock("../../config/axios", () => ({ default: { patch: vi.fn() } }));
import API from "../../config/axios";
import useChapterSync from "./useChapterSync";

const setup = initial => renderHook(() => {
  const [chapters, setChapters] = useState(initial);
  const sync = useChapterSync({ bookId: "b1", chapters, setChapters, enabled: false });
  return { chapters, setChapters, sync };
});

describe("useChapterSync", () => {
  beforeEach(() => API.patch.mockReset());

  it("sends only changed fields with the confirmed version", async () => {
    const { result } = setup([{ _id: "c1", title: "One", content: "<p>a</p>", summary: "", version: 3 }]);
    act(() => result.current.sync.markSaved(result.current.chapters));
    act(() => result.current.setChapters(list => [{ ...list[0], content: "<p>b</p>" }]));
    API.patch.mockResolvedValueOnce({ data: { version: 4, wordCount: 1 } });
    await act(() => result.current.sync.flush());
    expect(API.patch).toHaveBeenCalledWith("/books/b1/chapters/c1", { content: "<p>b</p>", version: 3 });
    expect(result.current.chapters[0].version).toBe(4);
    expect(result.current.sync.status).toBe("saved");

    await act(() => result.current.sync.flush()); // nothing changed since
    expect(API.patch).toHaveBeenCalledTimes(1);
  });

  it("surfaces a conflict and stops saving that chapter until resolved", async () => {
    const { result } = setup([{ _id: "c1", title: "One", content: "<p>a</p>", summary: "", version: 1 }]);
    act(() => result.current.sync.markSaved(result.current.chapters));
    act(() => result.current.setChapters(list => [{ ...list[0], content: "<p>mine</p>" }]));
    const server = { _id: "c1", title: "One", content: "<p>theirs</p>", summary: "", version: 5 };
    API.patch.mockRejectedValueOnce({ response: { status: 409, data: { chapter: server } } });
    await act(() => result.current.sync.flush());
    expect(result.current.sync.conflict.chapterId).toBe("c1");

    await act(() => result.current.sync.flush());
    expect(API.patch).toHaveBeenCalledTimes(1); // blocked while in conflict

    act(() => result.current.sync.keepMine());
    expect(result.current.chapters[0].version).toBe(5);
    API.patch.mockResolvedValueOnce({ data: { version: 6, wordCount: 1 } });
    await act(() => result.current.sync.flush());
    expect(API.patch).toHaveBeenLastCalledWith("/books/b1/chapters/c1", { content: "<p>mine</p>", version: 5 });
  });

  it("can take the other device's copy instead", async () => {
    const { result } = setup([{ _id: "c1", title: "One", content: "<p>a</p>", summary: "", version: 1 }]);
    act(() => result.current.sync.markSaved(result.current.chapters));
    act(() => result.current.setChapters(list => [{ ...list[0], content: "<p>mine</p>" }]));
    API.patch.mockRejectedValueOnce({ response: { status: 409, data: { chapter: { _id: "c1", title: "One", content: "<p>theirs</p>", summary: "", version: 2 } } } });
    await act(() => result.current.sync.flush());
    act(() => result.current.sync.takeTheirs());
    expect(result.current.chapters[0]).toMatchObject({ content: "<p>theirs</p>", version: 2 });
    await act(() => result.current.sync.flush());
    expect(API.patch).toHaveBeenCalledTimes(1);
  });
});
