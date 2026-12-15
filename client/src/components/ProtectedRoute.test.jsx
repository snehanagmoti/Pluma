import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./ProtectedRoute";

const tokenWithExp = exp => `x.${btoa(JSON.stringify({ id: "u1", exp }))}.y`;

const renderAt = () => render(
  <MemoryRouter initialEntries={["/secret"]}>
    <Routes>
      <Route path="/login" element={<div>login page</div>} />
      <Route element={<ProtectedRoute />}>
        <Route path="/secret" element={<div>secret page</div>} />
      </Route>
    </Routes>
  </MemoryRouter>
);

describe("ProtectedRoute", () => {
  it("redirects to login without a session", () => {
    renderAt();
    expect(screen.getByText("login page")).toBeInTheDocument();
  });

  it("shows the page with a valid, unexpired token", () => {
    localStorage.setItem("user", JSON.stringify({ _id: "u1" }));
    localStorage.setItem("token", tokenWithExp(Math.floor(Date.now() / 1000) + 3600));
    renderAt();
    expect(screen.getByText("secret page")).toBeInTheDocument();
  });

  it("clears an expired session and redirects", () => {
    localStorage.setItem("user", JSON.stringify({ _id: "u1" }));
    localStorage.setItem("token", tokenWithExp(Math.floor(Date.now() / 1000) - 10));
    renderAt();
    expect(screen.getByText("login page")).toBeInTheDocument();
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("clears a malformed token", () => {
    localStorage.setItem("user", "{}");
    localStorage.setItem("token", "garbage");
    renderAt();
    expect(screen.getByText("login page")).toBeInTheDocument();
    expect(localStorage.getItem("user")).toBeNull();
  });
});
