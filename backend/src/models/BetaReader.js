const mongoose = require("mongoose");

// A reader the author invited to read a book before (or while) it is public.
// "invited" until the reader accepts; access is granted only once accepted.
const BetaReaderSchema = new mongoose.Schema({
  book: { type: mongoose.Schema.Types.ObjectId, ref: "Book", required: true },
  reader: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  status: { type: String, enum: ["invited", "accepted"], default: "invited" },
  note: { type: String, maxlength: 300, default: "" }, // the author's message with the invite
  acceptedAt: { type: Date },
}, { timestamps: true });

BetaReaderSchema.index({ book: 1, reader: 1 }, { unique: true });
BetaReaderSchema.index({ reader: 1, status: 1, updatedAt: -1 });

module.exports = mongoose.model("BetaReader", BetaReaderSchema);
