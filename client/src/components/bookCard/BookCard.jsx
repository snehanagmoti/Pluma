import React from "react";
import "./BookCard.css";
import { useNavigate } from "react-router-dom";
import { FaStar, FaHeart, FaEye } from "react-icons/fa";
import API from "../../config/axios";
import BookCover from "../bookCover/BookCover";

export default function BookCard({ book, onSave, saved = false, context = "book-card" }) {
  const navigate = useNavigate();
  const openBook = () => {
    const canonicalId = book.canonicalId || (book.isExternal ? book._id : `pluma:${book._id}`);
    API.post("/recommendations/feedback", { canonicalId, event: "open", context }).catch(() => undefined);
    if (book.isExternal || book.source === "openlibrary") {
      const nextWindow = window.open(book.readUrl || book.openLibraryUrl, "_blank", "noopener,noreferrer");
      if (nextWindow) nextWindow.opener = null;
      return;
    }
    navigate(`/book/${book._id}`);
  };

  return (
    // The whole card is clickable with a mouse; keyboard and screen-reader
    // users get one real button (the title), so controls never nest.
    <div className="bookCard" onClick={openBook}>
      <div className="bookCardImgWrapper">
        <BookCover book={book} className="bookCardImg" />
        <div className="bookCardOverlay">
          <p className="bookCardPreview">
            {book.desc?.substring(0, 120) || "A captivating story awaits..."}
            {book.desc?.length > 120 ? "..." : ""}
          </p>
          <button className="bookCardReadBtn" tabIndex={-1} aria-hidden="true">{book.isExternal ? "Open book" : "Read now"}</button>
        </div>
        {book.isExternal && <span className="bookCardSource">Open Library</span>}
      </div>

      <div className="bookCardBody">
        <h3 className="bookCardTitle">
          <button type="button" className="bookCardTitleBtn" onClick={event => { event.stopPropagation(); openBook(); }}>{book.title}</button>
        </h3>
        <span className="bookCardAuthor">by {book.authorName}</span>
        {book.recommendation?.reasons?.[0] && <p className="bookCardReason">{book.recommendation.reasons[0]}</p>}

        <div className="bookCardGenres">
          {book.genres?.slice(0, 3).map((genre, i) => (
            <span key={i} className="bookCardGenre">{genre}</span>
          ))}
        </div>

        <div className="bookCardFooter">
          <div className="bookCardStat">
            <FaStar className="bookCardStatIconStar" />
            <span>{book.rating?.toFixed(1) || "0.0"}</span>
          </div>
          <div className="bookCardStat">
            <FaEye className="bookCardStatIconEye" />
            <span>{book.views || 0}</span>
          </div>
          <div className="bookCardStat">
            <FaHeart className="bookCardStatIconHeart" />
            <span>{book.likesCount ?? book.likes?.length ?? 0}</span>
          </div>
          {onSave && <button className={`bookCardSave ${saved ? "saved" : ""}`} onClick={event => { event.stopPropagation(); onSave(book); }}>{saved ? "Saved" : "+ Library"}</button>}
        </div>
      </div>
    </div>
  );
}
