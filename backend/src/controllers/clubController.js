// Book clubs: a group reading one Pluma book on a shared schedule, with a
// spoiler-safe discussion for each section of the plan.
const Group = require("../models/Group");
const Book = require("../models/Book");
const ClubPost = require("../models/ClubPost");
const ReadingProgress = require("../models/ReadingProgress");
const logger = require("../utils/logger");

const MAX_SECTIONS = 52;
const PAGE_SIZE = 50;
const DAY = 86_400_000;

const handle = (label, fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (err) {
    logger.error({ err }, label);
    return res.status(500).json({ message: "Something went wrong. Please try again." });
  }
};

const isMember = (group, userId) => group.members.some(member => String(member) === String(userId));

const loadClub = async (req, res, { admin = false } = {}) => {
  const group = await Group.findById(req.params.id).select("name kind book admin members schedule isPrivate").lean();
  if (!group) { res.status(404).json({ message: "Club not found" }); return null; }
  if (group.kind !== "book-club" || !group.book) { res.status(400).json({ message: "This channel isn't a book club with a book" }); return null; }
  if (admin && String(group.admin) !== req.user.id) { res.status(403).json({ message: "Only the club's host can change the plan" }); return null; }
  if (!admin && !isMember(group, req.user.id)) { res.status(403).json({ message: "Join the club to see its plan and discussions" }); return null; }
  return group;
};

// A section unlocks once the member has read to its last chapter.
const unlocked = (section, progress) => Boolean(progress && (
  progress.completed
  || progress.chapterIndex >= section.toChapter
  || (progress.completedChapters || []).includes(section.toChapter - 1)
));

const sectionState = (section, now) => (now < section.startsAt ? "upcoming" : now > section.dueAt ? "past" : "current");

// PUT /groups/:id/club/schedule { sections: [{ title?, fromChapter, toChapter, startsAt, dueAt }] } (host)
const setSchedule = handle("Set club schedule failed", async (req, res) => {
  const group = await loadClub(req, res, { admin: true });
  if (!group) return undefined;
  const book = await Book.findById(group.book).select("chapterCount").lean();
  const chapterCount = Math.max(1, book?.chapterCount || 1);
  const input = Array.isArray(req.body.sections) ? req.body.sections : null;
  if (!input || input.length > MAX_SECTIONS) return res.status(400).json({ message: `Send between 0 and ${MAX_SECTIONS} sections` });

  const previous = new Map((group.schedule || []).map(section => [`${section.fromChapter}-${section.toChapter}-${new Date(section.startsAt).getTime()}`, section]));
  const sections = [];
  for (const [i, raw] of input.entries()) {
    const fromChapter = Number(raw.fromChapter);
    const toChapter = Number(raw.toChapter);
    const startsAt = new Date(raw.startsAt);
    const dueAt = new Date(raw.dueAt);
    if (!Number.isInteger(fromChapter) || !Number.isInteger(toChapter) || fromChapter < 1 || toChapter < fromChapter || toChapter > chapterCount) {
      return res.status(400).json({ message: `Section ${i + 1}: chapters must be between 1 and ${chapterCount}` });
    }
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(dueAt.getTime()) || dueAt <= startsAt || dueAt - startsAt > 366 * DAY) {
      return res.status(400).json({ message: `Section ${i + 1}: check the dates` });
    }
    if (i > 0 && fromChapter <= sections[i - 1].toChapter) return res.status(400).json({ message: "Sections must follow each other without overlapping" });
    const key = `${fromChapter}-${toChapter}-${startsAt.getTime()}`;
    sections.push({
      title: String(raw.title || "").trim().slice(0, 80) || `Chapters ${fromChapter}${toChapter > fromChapter ? `–${toChapter}` : ""}`,
      fromChapter, toChapter, startsAt, dueAt,
      // Unchanged sections keep their reminder state; a section that already
      // started when the plan is saved isn't announced again.
      announced: previous.get(key)?.announced ?? startsAt <= new Date(),
    });
  }
  await Group.updateOne({ _id: group._id }, { $set: { schedule: sections } });
  res.status(200).json({ schedule: sections });
});

// GET /groups/:id/club (member): the plan, where I am, which sections I've
// unlocked, and how far the club has got (chapter -> members there).
const getClub = handle("Get club failed", async (req, res) => {
  const group = await loadClub(req, res);
  if (!group) return undefined;
  const now = new Date();
  const memberIds = group.members.slice(0, 10_000);
  const [book, mine, pace, postCounts] = await Promise.all([
    Book.findById(group.book).select("title authorName cover chapterCount privacy").lean(),
    ReadingProgress.findOne({ user: req.user.id, book: group.book }).select("chapterIndex completed completedChapters").lean(),
    ReadingProgress.aggregate([
      { $match: { book: group.book, user: { $in: memberIds } } },
      { $group: { _id: { $cond: ["$completed", "finished", "$chapterIndex"] }, members: { $sum: 1 } } },
    ]),
    ClubPost.aggregate([{ $match: { group: group._id } }, { $group: { _id: "$section", posts: { $sum: 1 } } }]),
  ]);
  const postsBy = new Map(postCounts.map(row => [row._id, row.posts]));
  const started = pace.reduce((sum, row) => sum + row.members, 0);
  res.status(200).json({
    book,
    members: group.members.length,
    myProgress: mine || null,
    pace: {
      notStarted: Math.max(0, memberIds.length - started),
      finished: pace.find(row => row._id === "finished")?.members || 0,
      byChapter: pace.filter(row => row._id !== "finished").map(row => ({ chapter: row._id + 1, members: row.members })).sort((a, b) => a.chapter - b.chapter),
    },
    sections: (group.schedule || []).map((section, index) => ({
      index,
      title: section.title,
      fromChapter: section.fromChapter,
      toChapter: section.toChapter,
      startsAt: section.startsAt,
      dueAt: section.dueAt,
      state: sectionState(section, now),
      unlocked: unlocked(section, mine),
      posts: postsBy.get(index) || 0,
    })),
    isHost: String(group.admin) === req.user.id,
  });
});

const loadSection = async (req, res) => {
  const group = await loadClub(req, res);
  if (!group) return null;
  const index = Number(req.params.section);
  const section = Number.isInteger(index) ? group.schedule?.[index] : null;
  if (!section) { res.status(404).json({ message: "Section not found" }); return null; }
  const progress = await ReadingProgress.findOne({ user: req.user.id, book: group.book }).select("chapterIndex completed completedChapters").lean();
  if (!unlocked(section, progress)) {
    res.status(403).json({ message: `Read up to chapter ${section.toChapter} to join this discussion`, locked: true });
    return null;
  }
  return { group, index };
};

// GET /groups/:id/club/sections/:section/posts?before=
const listPosts = handle("List club posts failed", async (req, res) => {
  const found = await loadSection(req, res);
  if (!found) return undefined;
  const filter = { group: found.group._id, section: found.index };
  const before = req.query.before ? new Date(req.query.before) : null;
  if (before && !Number.isNaN(before.getTime())) filter.createdAt = { $lt: before };
  const posts = await ClubPost.find(filter).sort({ createdAt: -1 }).limit(PAGE_SIZE + 1).populate("user", "username profilePic").lean();
  res.status(200).json({ posts: posts.slice(0, PAGE_SIZE), hasMore: posts.length > PAGE_SIZE });
});

// POST /groups/:id/club/sections/:section/posts { body }
const addPost = handle("Add club post failed", async (req, res) => {
  const body = String(req.body.body || "").trim();
  if (!body || body.length > 2000) return res.status(400).json({ message: "Write something (up to 2,000 characters)" });
  const found = await loadSection(req, res);
  if (!found) return undefined;
  const post = await ClubPost.create({ group: found.group._id, section: found.index, user: req.user.id, body });
  const populated = await post.populate("user", "username profilePic");
  res.status(201).json(populated.toObject());
});

// Job: announce sections that have started. Each section is claimed with an
// atomic update, so concurrent runs never notify twice.
const announceSections = async () => {
  const { createNotifications } = require("../utils/notifications");
  const now = new Date();
  let announced = 0;
  const cursor = Group.find({ kind: "book-club", schedule: { $elemMatch: { startsAt: { $lte: now }, announced: false } } })
    .select("name schedule members book").lean().cursor({ batchSize: 50 });
  for await (const group of cursor) {
    for (const section of group.schedule) {
      if (section.announced || section.startsAt > now) continue;
      const claimed = await Group.updateOne(
        { _id: group._id, schedule: { $elemMatch: { _id: section._id, announced: false } } },
        { $set: { "schedule.$.announced": true } }
      );
      if (!claimed.modifiedCount) continue;
      // Only the newest started section is worth a reminder.
      if (section.dueAt < now) continue;
      await createNotifications({
        recipients: group.members,
        type: "club_section",
        text: `${group.name}: time to read ${section.title} (due ${section.dueAt.toISOString().slice(0, 10)})`,
        link: `/groups/${group._id}`,
        entityId: group._id,
      });
      announced += 1;
    }
  }
  return { announced };
};

module.exports = { setSchedule, getClub, listPosts, addPost, announceSections, unlocked };
