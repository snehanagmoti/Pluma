import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProtectedRoute from "./ProtectedRoute";
import { storeUser, getStoredUser, clearSession } from "../config/session";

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
  it("redirects to login when nobody is signed in", () => {
    renderAt();
    expect(screen.getByText("login page")).toBeInTheDocument();
  });

  it("shows the page for a signed-in user", () => {
    storeUser({ _id: "u1", username: "ada" });
    renderAt();
    expect(screen.getByText("secret page")).toBeInTheDocument();
  });

  it("redirects after the session is cleared", () => {
    storeUser({ _id: "u1" });
    clearSession();
    renderAt();
    expect(screen.getByText("login page")).toBeInTheDocument();
  });
});

describe("session storage", () => {
  it("never stores tokens in localStorage", () => {
    storeUser({ _id: "u1", username: "ada", token: "secret-token", refreshToken: "r" });
    expect(localStorage.getItem("user")).not.toMatch(/secret-token/);
    expect(getStoredUser()).toEqual({ _id: "u1", username: "ada" });
  });

  it("tolerates corrupted stored data", () => {
    localStorage.setItem("user", "{not json");
    expect(getStoredUser()).toBeNull();
  });
});
