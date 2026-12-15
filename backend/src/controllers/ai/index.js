// AI endpoints, grouped by purpose. Each module owns one area so prompts and
// parsing for a feature live together and can be changed on their own.
module.exports = {
  ...require("./writing"),
  ...require("./analysis"),
  ...require("./companions"),
  ...require("./settings"),
};
