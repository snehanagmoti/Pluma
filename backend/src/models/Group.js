const mongoose = require("mongoose");

const GroupSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      unique: true,
    },
    description: {
      type: String,
      max: 500,
    },
    kind: {
      type: String,
      enum: ["topic", "book-club", "fan-club", "writing-circle"],
      default: "topic",
    },
    topics: [{ type: String, trim: true }],
    book: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Book",
      default: null,
    },
    isPrivate: {
      type: Boolean,
      default: false,
    },
    admin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    members: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
    },
    books: {
      type: [String], // IDs of books discussed or recommended in the group
      default: [],
    },
    // Book clubs: the reading plan, one section per stretch of chapters.
    schedule: {
      type: [{
        title: { type: String, maxlength: 80, default: "" },
        fromChapter: { type: Number, min: 1, required: true }, // 1-based, inclusive
        toChapter: { type: Number, min: 1, required: true },
        startsAt: { type: Date, required: true },
        dueAt: { type: Date, required: true },
        announced: { type: Boolean, default: false },
      }],
      default: [],
    },
    color: {
      type: String,
      default: "linear-gradient(135deg, #667eea, #764ba2)",
    },
    emoji: {
      type: String,
      default: "💬",
      maxlength: 8,
    },
  },
  { timestamps: true }
);

// Section-start reminders: clubs with a section that has started but has not
// been announced yet.
GroupSchema.index({ "schedule.startsAt": 1 }, { partialFilterExpression: { kind: "book-club" } });

module.exports = mongoose.model("Group", GroupSchema);
