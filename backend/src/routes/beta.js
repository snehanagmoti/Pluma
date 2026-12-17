// Beta reading from the reader's side: invites and accepting them.
const router = require("express").Router();
const { verifyToken } = require("../middleware/auth");
const beta = require("../controllers/betaController");

router.get("/invites", verifyToken, beta.myInvites);
router.post("/invites/:bookId/accept", verifyToken, beta.acceptInvite);

module.exports = router;
