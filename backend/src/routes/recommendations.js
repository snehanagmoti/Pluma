const router = require("express").Router();
const { verifyToken } = require("../middleware/auth");
const { recommendations, feedback, impressions, setPreferences } = require("../controllers/recommendationController");

router.use(verifyToken);
router.get("/", recommendations);
router.post("/feedback", feedback);
router.post("/impressions", impressions);
router.put("/preferences", setPreferences);

module.exports = router;
