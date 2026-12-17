// Who may read a book, in one place. Returns the viewer's role:
//   "author"  the writer
//   "beta"    an accepted beta reader (sees the whole manuscript, including
//             private drafts and scheduled chapters)
//   "reader"  anyone, because the book is public
//   null      no access
// The beta lookup is one indexed query and only runs for books the viewer
// could not otherwise read, so public reading pays nothing extra.
const BetaReader = require("../models/BetaReader");

// Author or co-author: may edit chapters. Needs `userId` and `coAuthors`.
const canEdit = (book, userId) => Boolean(book && userId && (
  String(book.userId) === String(userId) || (book.coAuthors || []).some(id => String(id) === String(userId))
));

const isBetaReader = (bookId, userId) => (userId
  ? BetaReader.exists({ book: bookId, reader: userId, status: "accepted" }).then(Boolean)
  : Promise.resolve(false));

const roleFor = async (book, userId) => {
  if (!book) return null;
  if (userId && String(book.userId) === String(userId)) return "author";
  if (canEdit(book, userId)) return "coauthor";
  if (book.privacy === "public") return (await isBetaReader(book._id, userId)) ? "beta" : "reader";
  return (await isBetaReader(book._id, userId)) ? "beta" : null;
};

// Cheaper variant for hot read paths: no beta lookup for public books.
const canRead = async (book, userId) => {
  if (!book) return false;
  if (book.privacy === "public" || canEdit(book, userId)) return true;
  return isBetaReader(book._id, userId);
};

module.exports = { roleFor, canRead, canEdit, isBetaReader };
