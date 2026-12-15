import { render } from "@testing-library/react";
import SafeRichText from "./SafeRichText";

describe("SafeRichText", () => {
  it("renders allowed formatting", () => {
    const { container } = render(<SafeRichText html="<p>Hello <strong>reader</strong></p>" />);
    expect(container.querySelector("strong")).toHaveTextContent("reader");
  });

  it("strips scripts, event handlers and javascript: links", () => {
    const { container } = render(
      <SafeRichText html={'<p onclick="alert(1)">Hi</p><script>alert(1)</script><a href="javascript:alert(1)">x</a><img src="x" onerror="alert(1)">'} />
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("[onclick]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toMatch(/javascript:|onerror|onclick/i);
  });

  it("only allows https images and opens links safely", () => {
    const { container } = render(<SafeRichText html={'<img src="https://cdn.example/a.png"><a href="https://example.com">go</a>'} />);
    expect(container.querySelector("img")).toHaveAttribute("src", "https://cdn.example/a.png");
    const link = container.querySelector("a");
    expect(link).toHaveAttribute("rel", "noreferrer noopener");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("turns plain text paragraphs into <p> elements", () => {
    const { container } = render(<SafeRichText html={"One\n\nTwo"} />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
  });
});
