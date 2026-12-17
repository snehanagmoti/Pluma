import React from "react";
import { NavLink, useLocation } from "react-router-dom";
import { HiHome } from "react-icons/hi";
import { MdLibraryBooks, MdBookmark } from "react-icons/md";
import { FaFeatherAlt, FaEnvelope } from "react-icons/fa";
import "./BottomNav.css";

const ITEMS = [
  { to: "/", label: "Discover", icon: HiHome, end: true },
  { to: "/catalog", label: "Catalog", icon: MdLibraryBooks },
  { to: "/projects", label: "Write", icon: FaFeatherAlt },
  { to: "/bookmarks", label: "Library", icon: MdBookmark },
  { to: "/messages", label: "Messages", icon: FaEnvelope },
];

// Full-screen pages keep the whole viewport for reading or writing.
const HIDDEN_ON = [/^\/reader\//, /^\/write\//, /^\/canvas/, /^\/planning/];

// Phone and tablet navigation (the sidebar is hidden below 900px).
export default function BottomNav() {
  const { pathname } = useLocation();
  if (HIDDEN_ON.some(pattern => pattern.test(pathname))) return null;
  return (
    <nav className="bottomNav" aria-label="Main">
      {ITEMS.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={({ isActive }) => `bottomNavItem${isActive ? " active" : ""}`}>
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
