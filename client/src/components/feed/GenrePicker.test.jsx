import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("../../config/axios", () => ({ default: { put: vi.fn() } }));
import API from "../../config/axios";
import GenrePicker from "./GenrePicker";

describe("GenrePicker", () => {
  beforeEach(() => API.put.mockReset());

  it("saves the picked genres and tells the feed to reload", async () => {
    const onSaved = vi.fn();
    API.put.mockResolvedValueOnce({ data: { genres: ["fantasy", "mystery"] } });
    render(<GenrePicker onSaved={onSaved} />);
    const save = screen.getByRole("button", { name: "Show my picks" });
    expect(save).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Fantasy" }));
    fireEvent.click(screen.getByRole("button", { name: "Mystery" }));
    expect(screen.getByRole("button", { name: "Fantasy" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(API.put).toHaveBeenCalledWith("/recommendations/preferences", { genres: ["Fantasy", "Mystery"] });
  });

  it("shows an error and stays open when saving fails", async () => {
    const onSaved = vi.fn();
    API.put.mockRejectedValueOnce(new Error("offline"));
    render(<GenrePicker onSaved={onSaved} />);
    fireEvent.click(screen.getByRole("button", { name: "Horror" }));
    fireEvent.click(screen.getByRole("button", { name: "Show my picks" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't save");
    expect(onSaved).not.toHaveBeenCalled();
  });
});
