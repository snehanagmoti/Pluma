const logger = require("../utils/logger");
const Notification = require("../models/Notification");
const realtime = require("../realtime");

const createNotification = async ({ recipient, actor, type, text, link = "", entityId = null }) => {
  if (!recipient || (actor && recipient.toString() === actor.toString())) return null;
  try {
    const notification = await Notification.create({ recipient, actor, type, text, link, entityId });
    realtime.emitToUser(recipient, "notification:new", notification.toObject());
    return notification;
  } catch (error) {
    logger.error({ err: error.message }, "Notification creation failed");
    return null;
  }
};

const createNotifications = async ({ recipients = [], actor, type, text, link = "", entityId = null }) => {
  const uniqueRecipients = [...new Set(recipients.map(recipient => recipient?.toString()).filter(Boolean))]
    .filter(recipient => !actor || recipient !== actor.toString())
    .slice(0, 500);
  if (uniqueRecipients.length === 0) return [];
  try {
    const created = await Notification.insertMany(uniqueRecipients.map(recipient => ({
      recipient,
      actor,
      type,
      text,
      link,
      entityId,
    })));
    for (const notification of created) realtime.emitToUser(notification.recipient, "notification:new", notification.toObject());
    return created;
  } catch (error) {
    logger.error({ err: error.message }, "Bulk notification creation failed");
    return [];
  }
};

module.exports = { createNotification, createNotifications };
