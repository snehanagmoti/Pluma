import React, { useState } from "react";
import "./BookCover.css";

// Cover palettes for generated covers: [background from, background to, ink].
const PALETTES = [
  ["#2b1d3a", "#6b3f7a", "#f6e7ff"],
  ["#14324a", "#2f7a8c", "#e8fbff"],
  ["#3a1f1a", "#a0522d", "#fff1e6"],
  ["#1d3a2b", "#4f8a5b", "#effff2"],
  ["#3a2a12", "#c9962c", "#fff8e1"],
  ["#2a1230", "#dd2476", "#ffe9f3"],
  ["#101828", "#475467", "#f2f4f7"],
  ["#40142a", "#ff512f", "#fff0ea"],
];

const hash = text => {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
};

// A book's cover image, or (when there is none, or it fails to load) a
// generated typographic cover: the same book always gets the same colours,
// so covers stay recognisable without any image download.
export default function BookCover({ book, className = "", size = "card", alt }) {
  const [failed, setFailed] = useState(false);
  const title = book?.title || "Untitled";
  const author = book?.authorName || "";
  const label = alt ?? `${title}${author ? ` by ${author}` : ""}`;

  if (book?.cover && !failed) {
    return <img className={`bookCover bookCover-${size} ${className}`} src={book.cover} alt={label} loading="lazy" decoding="async" onError={() => setFailed(true)} />;
  }

  const seed = hash(`${title}|${author}`);
  const [from, to, ink] = PALETTES[seed % PALETTES.length];
  const angle = 120 + (seed % 90);
  const genre = book?.genres?.[0];
  return (
    <div
      className={`bookCover bookCoverGenerated bookCover-${size} ${className}`}
      role="img"
      aria-label={label}
      style={{ background: `linear-gradient(${angle}deg, ${from}, ${to})`, color: ink }}
    >
      <span className="bookCoverRule" aria-hidden="true" />
      <span className="bookCoverTitle" aria-hidden="true">{title}</span>
      {author && <span className="bookCoverAuthor" aria-hidden="true">{author}</span>}
      {genre && <span className="bookCoverGenre" aria-hidden="true">{genre}</span>}
    </div>
  );
}
