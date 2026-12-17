// src/routes/books.js
const router = require("express").Router();
const createRateLimiter = require("../middleware/rateLimiter");
const { validateObjectIdParam } = require("../middleware/validateObjectId");
router.param("id", validateObjectIdParam);
router.param("chapterId", validateObjectIdParam);
router.param("revisionId", validateObjectIdParam);
const { verifyToken } = require("../middleware/auth");
const {
  createBook,
  getAllBooks,
  getMyBooks,
  getBook,
  updateBook,
  deleteBook,
  likeBook,
  addComment,
  getPlanningBoard,
  updatePlanningBoard,
  getStoryCanvas,
  updateStoryCanvas,
  getBookAnalytics,
  exportEpub,
  exportPdf,
} = require("../controllers/bookController");
const {
  listChapters,
  getChapter,
  createChapter,
  updateChapter,
  deleteChapter,
  listChapterRevisions,
  getChapterRevision,
  restoreChapterRevision,
  reorderChapters,
  replaceChapters,
  getChapterRecap,
} = require("../controllers/chapterController");

// Public
router.get("/all", verifyToken, getAllBooks);
router.get("/mine", verifyToken, getMyBooks);

// Protected
router.post("/", verifyToken, createBook);
router.get("/:id/planning", verifyToken, getPlanningBoard);
router.put("/:id/planning", verifyToken, updatePlanningBoard);
router.get("/:id/canvas", verifyToken, getStoryCanvas);
router.put("/:id/canvas", verifyToken, updateStoryCanvas);
// Chapters (one document each; see models/Chapter.js)
router.get("/:id/analytics", verifyToken, getBookAnalytics);
const coAuthors = require("../controllers/coAuthorController");
router.get("/:id/coauthors", verifyToken, coAuthors.listCoAuthors);
router.post("/:id/coauthors", verifyToken, createRateLimiter(20, 60, { name: "coauthor-add" }), coAuthors.addCoAuthor);
router.delete("/:id/coauthors/:userId", verifyToken, coAuthors.removeCoAuthor);

const beta = require("../controllers/betaController");
const betaFeedbackLimit = createRateLimiter(30, 60, { name: "beta-feedback" });
router.get("/:id/beta/readers", verifyToken, beta.listReaders);
router.post("/:id/beta/readers", verifyToken, createRateLimiter(30, 60, { name: "beta-invite" }), beta.inviteReader);
router.delete("/:id/beta/readers/:userId", verifyToken, beta.removeReader);
router.get("/:id/beta/comments", verifyToken, beta.listComments);
router.post("/:id/beta/comments", verifyToken, betaFeedbackLimit, beta.addComment);
router.patch("/:id/beta/comments/:commentId", verifyToken, beta.updateComment);
router.get("/:id/beta/summary", verifyToken, beta.summary);

const exportLimit = createRateLimiter(10, 60, { name: "book-export" });
router.get("/:id/export.epub", verifyToken, exportLimit, exportEpub);
router.get("/:id/export.pdf", verifyToken, exportLimit, exportPdf);
router.get("/:id/chapters", verifyToken, listChapters);
router.post("/:id/chapters", verifyToken, createChapter);
router.put("/:id/chapters", verifyToken, replaceChapters);
router.put("/:id/chapters/order", verifyToken, reorderChapters);
router.get("/:id/chapters/:chapterId", verifyToken, getChapter);
router.get("/:id/chapters/:chapterId/recap", verifyToken, createRateLimiter(60, 60, { name: "chapter-recap" }), getChapterRecap);
router.patch("/:id/chapters/:chapterId", verifyToken, updateChapter);
router.delete("/:id/chapters/:chapterId", verifyToken, deleteChapter);
router.get("/:id/chapters/:chapterId/revisions", verifyToken, listChapterRevisions);
router.get("/:id/chapters/:chapterId/revisions/:revisionId", verifyToken, getChapterRevision);
router.post("/:id/chapters/:chapterId/revisions/:revisionId/restore", verifyToken, restoreChapterRevision);

router.get("/:id", verifyToken, getBook);
router.put("/:id", verifyToken, updateBook);
router.delete("/:id", verifyToken, deleteBook);
router.put("/:id/like", verifyToken, likeBook);

// ADD COMMENT
router.post("/:id/comment", verifyToken, addComment);

module.exports = router;
