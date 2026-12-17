// Print-ready PDF export of a book, streamed chapter by chapter.
//
// Chapters are read with a cursor and written straight to the response, so
// memory stays flat however long the book is. Chapter titles become PDF
// bookmarks (the reader's sidebar table of contents) and each page gets a
// running footer with the book title and page number.
const PDFDocument = require("pdfkit");
const Chapter = require("../../models/Chapter");
const { decode } = require("./xhtml");

const FONTS = {
  regular: "Times-Roman",
  bold: "Times-Bold",
  italic: "Times-Italic",
  boldItalic: "Times-BoldItalic",
};
const BLOCKS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "li", "pre"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "noscript", "template"]);

// The built-in PDF fonts cover Windows-1252. Other characters are swapped for
// close equivalents or dropped rather than printed as boxes.
const WIN_ANSI_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
const printable = text => String(text)
  .replace(/[‐-‒]/g, "-")
  .replace(/[\u00a0\u2000-\u200b\u202f]/g, " ")
  .replace(/./gsu, ch => (ch === "\n" || (ch >= " " && ch <= "ÿ") || WIN_ANSI_EXTRA.has(ch) ? ch : ""));

// Editor HTML -> blocks of styled text runs.
const toBlocks = html => {
  const blocks = [];
  let current = null;
  let bold = 0;
  let italic = 0;
  let dropping = null;
  let list = null;
  const open = type => {
    current = { type, runs: [], index: type === "li" && list ? ++list.n : 0, ordered: list?.ordered };
    blocks.push(current);
  };
  const tokens = String(html || "").split(/(<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>)/);
  for (const token of tokens) {
    if (!token || token.startsWith("<!--")) continue;
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(token);
    if (!tag) {
      if (dropping) continue;
      const text = printable(decode(token)).replace(/\s+/g, " ");
      if (!text.trim() && !current) continue;
      if (!current) open("p");
      current.runs.push({ text, bold: bold > 0, italic: italic > 0 });
      continue;
    }
    const closing = tag[1] === "/";
    const name = tag[2].toLowerCase();
    if (dropping) { if (closing && name === dropping) dropping = null; continue; }
    if (DROP_WITH_CONTENT.has(name)) { if (!closing && !token.endsWith("/>")) dropping = name; continue; }
    if (name === "strong" || name === "b") bold += closing ? -1 : 1;
    else if (name === "em" || name === "i") italic += closing ? -1 : 1;
    else if (name === "ul" || name === "ol") list = closing ? null : { ordered: name === "ol", n: 0 };
    else if (name === "br" && current) current.runs.push({ text: "\n", bold: false, italic: false });
    else if (name === "hr") { blocks.push({ type: "hr", runs: [] }); current = null; }
    else if (BLOCKS.has(name)) {
      if (closing) current = null;
      else open(name === "div" ? "p" : name);
    }
    bold = Math.max(0, bold);
    italic = Math.max(0, italic);
  }
  return blocks.filter(block => block.type === "hr" || block.runs.some(run => run.text.trim()));
};

const fontFor = run => (run.bold && run.italic ? FONTS.boldItalic : run.bold ? FONTS.bold : run.italic ? FONTS.italic : FONTS.regular);

// pdfkit drops the leading space of a continued segment and justifies mixed
// runs unevenly, so spaces are moved to the end of the previous run and
// multi-style paragraphs are set ragged-right.
const writeRuns = (doc, runs, options) => {
  const merged = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.bold === run.bold && last.italic === run.italic) last.text += run.text;
    else merged.push({ ...run });
  }
  for (let i = 1; i < merged.length; i += 1) {
    const lead = /^\s+/.exec(merged[i].text);
    if (lead) {
      merged[i - 1].text += lead[0];
      merged[i].text = merged[i].text.slice(lead[0].length);
    }
  }
  merged[0].text = merged[0].text.replace(/^\s+/, "");
  merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/\s+$/, "");
  const align = merged.length > 1 && options.align === "justify" ? "left" : options.align;
  merged.forEach((run, i) => {
    doc.font(fontFor(run)).text(run.text, { ...options, align, continued: i < merged.length - 1 });
  });
};

const writeBlock = (doc, block, width) => {
  const left = doc.page.margins.left;
  switch (block.type) {
    case "hr":
      doc.moveDown(0.5).font(FONTS.regular).fontSize(12).text("*   *   *", left, doc.y, { width, align: "center" }).moveDown(0.5);
      return;
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
      doc.moveDown(0.6).fontSize(block.type === "h1" ? 18 : block.type === "h2" ? 15 : 13);
      writeRuns(doc, block.runs.map(run => ({ ...run, bold: true })), { width, align: "left" });
      doc.moveDown(0.3).fontSize(11.5);
      return;
    case "blockquote":
      doc.fontSize(11.5);
      doc.x = left + 24;
      writeRuns(doc, block.runs.map(run => ({ ...run, italic: !run.italic })), { width: width - 48, align: "left" });
      doc.x = left;
      doc.moveDown(0.6);
      return;
    case "li": {
      const marker = block.ordered ? `${block.index}. ` : "•  ";
      doc.fontSize(11.5).font(FONTS.regular).text(marker, left + 14, doc.y, { continued: true });
      writeRuns(doc, block.runs, { width: width - 28, align: "left" });
      doc.x = left;
      return;
    }
    default:
      doc.fontSize(11.5);
      writeRuns(doc, block.runs, { width, align: "justify", indent: 18, lineGap: 2.5 });
      doc.moveDown(0.35);
  }
};

// Writes the PDF to `output` (an HTTP response or any writable stream).
const writePdf = async (book, output, { includeScheduled = true } = {}) => {
  const title = printable(book.title || "Untitled");
  const author = printable(book.authorName || "Unknown author");
  const doc = new PDFDocument({
    size: "A5",
    margins: { top: 56, bottom: 56, left: 50, right: 50 },
    info: { Title: title, Author: author, Creator: "Pluma" },
    autoFirstPage: false,
  });
  const done = new Promise((resolve, reject) => {
    output.on("finish", resolve);
    output.on("close", resolve);
    output.on("error", reject);
    doc.on("error", reject);
  });
  doc.pipe(output);

  let pageNumber = 0;
  let footer = true;
  doc.on("pageAdded", () => {
    pageNumber += 1;
    if (!footer) return;
    const { x, y } = doc;
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // let the footer sit below the text area
    doc.font(FONTS.italic).fontSize(8.5).fillColor("#666")
      .text(`${title}  ·  ${pageNumber}`, doc.page.margins.left, doc.page.height - 36, {
        width: doc.page.width - doc.page.margins.left - doc.page.margins.right, align: "center", lineBreak: false,
      });
    doc.page.margins.bottom = bottom;
    doc.fillColor("#111").font(FONTS.regular).fontSize(11.5);
    doc.x = x;
    doc.y = y;
  });

  // Title page, without a footer.
  footer = false;
  doc.addPage();
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  doc.fillColor("#111").font(FONTS.bold).fontSize(24).text(title, doc.page.margins.left, doc.page.height * 0.3, { width, align: "center" });
  doc.moveDown(0.8).font(FONTS.italic).fontSize(14).text(author, { width, align: "center" });
  if (book.desc) doc.moveDown(3).font(FONTS.regular).fontSize(10).text(printable(book.desc).slice(0, 1200), { width, align: "center" });
  footer = true;

  const now = new Date();
  const filter = { book: book._id, ...(!includeScheduled && { $or: [{ releaseAt: null }, { releaseAt: { $lte: now } }] }) };
  let chapters = 0;
  for await (const chapter of Chapter.find(filter).select("title content order").sort({ order: 1 }).lean().cursor({ batchSize: 10 })) {
    chapters += 1;
    const chapterTitle = printable(chapter.title || `Chapter ${chapters}`);
    doc.addPage();
    doc.outline.addItem(chapterTitle);
    doc.font(FONTS.bold).fontSize(17).text(chapterTitle, doc.page.margins.left, doc.page.margins.top + 40, { width, align: "center" });
    doc.moveDown(1.5);
    for (const block of toBlocks(chapter.content)) writeBlock(doc, block, width);
    // Let the response drain between chapters instead of buffering the book.
    if (output.writableNeedDrain) await new Promise(resolve => output.once("drain", resolve));
  }
  doc.end();
  await done;
  return { chapters, pages: pageNumber };
};

module.exports = { writePdf, toBlocks };
