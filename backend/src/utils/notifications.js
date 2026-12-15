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

// Many recipients (e.g. every member of a channel): handed to the job queue
// so the request returns immediately and large fan-outs are chunked.
const createNotifications = async ({ recipients = [], actor, type, text, link = "", entityId = null }) => {
  const uniqueRecipients = [...new Set(recipients.map(recipient => recipient?.toString()).filter(Boolean))]
    .filter(recipient => !actor || recipient !== actor.toString());
  if (uniqueRecipients.length === 0) return { queued: 0 };
  try {
    const { enqueue } = require("../jobs/queue");
    await enqueue("notifications.fanout", { recipients: uniqueRecipients, actor: actor ? String(actor) : null, type, text, link, entityId: entityId ? String(entityId) : null });
    return { queued: uniqueRecipients.length };
  } catch (error) {
    logger.error({ err: error.message }, "Queueing notifications failed");
    return { queued: 0 };
  }
};

module.exports = { createNotification, createNotifications };
