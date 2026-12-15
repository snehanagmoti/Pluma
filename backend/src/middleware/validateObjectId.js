const mongoose = require("mongoose");

// router.param handler: rejects malformed ids with 400 before any handler
// runs, so bad input never reaches Mongo as a CastError (which surfaced as 500).
const validateObjectIdParam = (req, res, next, value) => {
  if (!mongoose.isValidObjectId(value) || String(value).length !== 24) {
    return res.status(400).json({ message: "Invalid identifier" });
  }
  return next();
};

module.exports = { validateObjectIdParam };
