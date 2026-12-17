import React, { useState } from "react";
import API from "../../config/axios";

const GENRES = ["Fantasy", "Romance", "Mystery", "Thriller", "Sci-Fi", "Horror", "Adventure", "Historical", "Poetry", "Drama", "Comedy", "Non-fiction"];
const MAX_PICKS = 10;

// Shown to readers with no reading history yet: a few picked genres seed
// their recommendations until their own reading takes over.
export default function GenrePicker({ onSaved }) {
  const [picked, setPicked] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const toggle = genre => setPicked(current => current.includes(genre)
    ? current.filter(item => item !== genre)
    : current.length < MAX_PICKS ? [...current, genre] : current);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await API.put("/recommendations/preferences", { genres: picked });
      onSaved?.();
    } catch {
      setError("Couldn't save your picks. Please try again.");
    }
    setSaving(false);
  };

  return (
    <section className="genrePicker" aria-labelledby="genrePickerTitle">
      <h2 id="genrePickerTitle">What do you like to read?</h2>
      <p>Pick a few genres and we'll tailor your picks. Your reading will fine-tune them from there.</p>
      <div className="genrePickerChips">
        {GENRES.map(genre => (
          <button
            key={genre}
            type="button"
            className={`genreChip ${picked.includes(genre) ? "active" : ""}`}
            aria-pressed={picked.includes(genre)}
            onClick={() => toggle(genre)}
          >
            {genre}
          </button>
        ))}
      </div>
      {error && <p className="genrePickerError" role="alert">{error}</p>}
      <button type="button" className="genrePickerSave" onClick={save} disabled={!picked.length || saving}>
        {saving ? "Saving..." : "Show my picks"}
      </button>
    </section>
  );
}
