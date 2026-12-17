import React from "react";
import { Navigate, Outlet } from "react-router-dom";
import { getStoredUser } from "../config/session";
import BottomNav from "./bottomNav/BottomNav";

// The session itself is an httpOnly cookie the API validates on every call
// (and silently refreshes). Here we only need to know whether someone signed
// in on this browser; an expired session is handled by the API client, which
// redirects to /login when a refresh is no longer possible.
export default function ProtectedRoute() {
  if (!getStoredUser()) return <Navigate to="/login" replace />;
  return (
    <>
      <Outlet />
      <BottomNav />
    </>
  );
}
