import React from "react";
import "./Sidebar.css";
import { MdGroup, MdBookmark, MdForum, MdLibraryBooks } from "react-icons/md";
import { FaBookOpen, FaFeatherAlt, FaEnvelope, FaBell, FaUserFriends } from "react-icons/fa";
import { HiHome } from "react-icons/hi";
import { useNavigate, useLocation, Link } from "react-router-dom";

export default function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();

  const user = JSON.parse(localStorage.getItem("user"));
  const username = user?.username || "User";
  const avatar = user?.avatar || user?.profilePicture;

  const isActive = (path) => location.pathname === path;

  return (
    <div className="sidebar">
      <div className="sidebarWrapper">

        {/* User Mini Profile Card */}
        <div className="sidebarUserCard" onClick={() => navigate(`/profile/${username}`)}>
          <div className="sidebarUserAvatar">
            {avatar ? (
              <img src={avatar} alt="" className="sidebarUserImg" />
            ) : (
              <span>{username.charAt(0).toUpperCase()}</span>
            )}
          </div>
          <div className="sidebarUserInfo">
            <span className="sidebarUserName">{username}</span>
            <span className="sidebarUserLevel">Reader Level 3</span>
          </div>
        </div>

        <ul className="sidebarList">
          <li
            className={`sidebarListItem ${isActive('/') ? 'active' : ''}`}
            onClick={() => navigate("/")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/"))(); } }}
            role="link"
            tabIndex={0}
          >
            <HiHome className="sidebarIcon" />
            <span className="sidebarListItemText">Discover Books</span>
          </li>
          <li
            className={`sidebarListItem ${isActive('/catalog') ? 'active' : ''}`}
            onClick={() => navigate("/catalog")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/catalog"))(); } }}
            role="link"
            tabIndex={0}
          >
            <MdLibraryBooks className="sidebarIcon" />
            <span className="sidebarListItemText">Real Book Catalog</span>
          </li>
          <li
            className={`sidebarListItem ${isActive('/community') ? 'active' : ''}`}
            onClick={() => navigate("/community")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/community"))(); } }}
            role="link"
            tabIndex={0}
          >
            <MdForum className="sidebarIcon" />
            <span className="sidebarListItemText">Community Feed</span>
          </li>
          <li
            className={`sidebarListItem ${location.pathname.startsWith('/messages') ? 'active' : ''}`}
            onClick={() => navigate("/messages")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/messages"))(); } }}
            role="link"
            tabIndex={0}
          >
            <FaEnvelope className="sidebarIcon" />
            <span className="sidebarListItemText">Messages</span>
          </li>
          <li
            className={`sidebarListItem ${isActive('/notifications') ? 'active' : ''}`}
            onClick={() => navigate("/notifications")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/notifications"))(); } }}
            role="link"
            tabIndex={0}
          >
            <FaBell className="sidebarIcon" />
            <span className="sidebarListItemText">Notifications</span>
          </li>
          <li
            className={`sidebarListItem ${isActive('/beta') ? 'active' : ''}`}
            onClick={() => navigate("/beta")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); navigate("/beta"); } }}
            role="link"
            tabIndex={0}
          >
            <FaUserFriends className="sidebarIcon" />
            <span className="sidebarListItemText">Beta reads</span>
          </li>
          <li
            className={`sidebarListItem ${isActive('/bookmarks') ? 'active' : ''}`}
            onClick={() => navigate("/bookmarks")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/bookmarks"))(); } }}
            role="link"
            tabIndex={0}
          >
            <MdBookmark className="sidebarIcon" />
            <span className="sidebarListItemText">Bookmarks</span>
          </li>
          <li
            className={`sidebarListItem ${location.pathname.startsWith('/groups') ? 'active' : ''}`}
            onClick={() => navigate("/groups")}
            onKeyDown={event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); (() => navigate("/groups"))(); } }}
            role="link"
            tabIndex={0}
          >
            <MdGroup className="sidebarIcon" />
            <span className="sidebarListItemText">Channels & Clubs</span>
          </li>
        </ul>

        {/* Reading Stats Widget */}
        <div className="sidebarWidget">
          <h4 className="sidebarWidgetTitle">Your Reading Journey</h4>
          <div className="sidebarStatItem">
            <div className="sidebarStatIconWrapper">
              <FaBookOpen className="sidebarStatIcon" />
            </div>
            <div className="sidebarStatInfo">
              <span className="sidebarStatValue">{user?.readingStats?.booksRead || 0}</span>
              <span className="sidebarStatLabel">Books Read</span>
            </div>
          </div>
          <div className="sidebarStatItem">
            <div className="sidebarStatIconWrapper gold">
              <FaFeatherAlt className="sidebarStatIcon" />
            </div>
            <div className="sidebarStatInfo">
              <span className="sidebarStatValue">{user?.readingStats?.readingStreak || 0} Days</span>
              <span className="sidebarStatLabel">Current Streak</span>
            </div>
          </div>
          <Link to="/reading-stats" className="sidebarStatsLink">Goals, badges and your year in books</Link>
        </div>

      </div>
    </div>
  );
}
