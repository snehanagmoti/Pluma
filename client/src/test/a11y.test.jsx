import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import axe from "axe-core";

vi.mock("../config/axios", () => ({ default: { post: vi.fn(() => Promise.resolve()), put: vi.fn(), get: vi.fn() } }));
import BookCard from "../components/bookCard/BookCard";
import BookCover from "../components/bookCover/BookCover";
import BottomNav from "../components/bottomNav/BottomNav";
import GenrePicker from "../components/feed/GenrePicker";

// Automated accessibility checks (axe-core) for shared building blocks.
// jsdom has no layout, so colour-contrast is checked in the browser instead.
const audit = async container => {
  const results = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  return results.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(" ")).join(", ")}`);
};

const book = { _id: "6b21463794bef19b1d8b0cfb", title: "Velvet of raven", authorName: "seed_1", genres: ["mystery"], rating: 4.2, views: 10, recommendation: { reasons: ["Because you liked Tide of raven"] } };

describe("accessibility", () => {
  it("book card and generated cover", async () => {
    const { container } = render(<MemoryRouter><BookCard book={book} /><BookCover book={{ title: "No image" }} /></MemoryRouter>);
    expect(await audit(container)).toEqual([]);
  });

  it("bottom navigation", async () => {
    const { container } = render(<MemoryRouter initialEntries={["/catalog"]}><BottomNav /></MemoryRouter>);
    expect(container.querySelector('[aria-current="page"]').textContent).toBe("Catalog");
    expect(await audit(container)).toEqual([]);
  });

  it("genre picker", async () => {
    const { container } = render(<GenrePicker onSaved={() => undefined} />);
    expect(await audit(container)).toEqual([]);
  });
});
