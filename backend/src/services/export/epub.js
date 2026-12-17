// EPUB 3 export of a book, streamed chapter by chapter.
const Chapter = require("../../models/Chapter");
const { createZipWriter } = require("./zipStream");
const { toXhtml, escapeXml } = require("./xhtml");

const CSS = `body { font-family: Georgia, serif; line-height: 1.6; margin: 0 5%; }
h1 { font-size: 1.6em; margin: 2em 0 1em; text-align: center; }
p { margin: 0 0 .8em; text-indent: 0; }
blockquote { margin: 1em 2em; font-style: italic; }
.titlepage { text-align: center; margin-top: 30%; }
.titlepage .author { margin-top: 1em; font-size: 1.2em; }
.titlepage .description { margin-top: 3em; font-size: .9em; font-style: italic; }`;

const page = (title, body, lang) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="UTF-8"/><title>${escapeXml(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>${body}</body>
</html>`;

const fileName = (title, fallback) =>
  (String(title || "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 80) || fallback);

// Writes the EPUB to `output` (an HTTP response or any writable stream).
const writeEpub = async (book, output, { includeScheduled = true } = {}) => {
  const zip = createZipWriter(output);
  const lang = /^[a-z]{2}(-[A-Za-z]{2})?$/.test(book.language || "") ? book.language : "en";
  const title = book.title || "Untitled";
  const author = book.authorName || "Unknown author";

  await zip.add("mimetype", "application/epub+zip", { store: true }); // must be first and uncompressed
  await zip.add("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`);
  await zip.add("OEBPS/style.css", CSS);
  await zip.add("OEBPS/title.xhtml", page(title, `<section class="titlepage" epub:type="titlepage"><h1>${escapeXml(title)}</h1><p class="author">${escapeXml(author)}</p>${book.desc ? `<p class="description">${escapeXml(book.desc)}</p>` : ""}</section>`, lang));

  const now = new Date();
  const filter = { book: book._id, ...(!includeScheduled && { $or: [{ releaseAt: null }, { releaseAt: { $lte: now } }] }) };
  const toc = [];
  let n = 0;
  for await (const chapter of Chapter.find(filter).select("title content order").sort({ order: 1 }).lean().cursor({ batchSize: 20 })) {
    n += 1;
    const href = `chapter-${n}.xhtml`;
    const chapterTitle = chapter.title || `Chapter ${n}`;
    toc.push({ href, title: chapterTitle });
    await zip.add(`OEBPS/${href}`, page(chapterTitle, `<section epub:type="chapter"><h1>${escapeXml(chapterTitle)}</h1>${toXhtml(chapter.content)}</section>`, lang));
  }

  await zip.add("OEBPS/nav.xhtml", page("Contents", `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${toc.map(item => `<li><a href="${item.href}">${escapeXml(item.title)}</a></li>`).join("")}</ol></nav>`, lang));
  const modified = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  await zip.add("OEBPS/content.opf", `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="${lang}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:pluma:book:${book._id}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>${lang}</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>
${toc.map((item, i) => `    <item id="c${i + 1}" href="${item.href}" media-type="application/xhtml+xml"/>`).join("\n")}
  </manifest>
  <spine>
    <itemref idref="title"/>
    <itemref idref="nav"/>
${toc.map((_, i) => `    <itemref idref="c${i + 1}"/>`).join("\n")}
  </spine>
</package>`);
  await zip.finish();
  return { chapters: toc.length };
};

module.exports = { writeEpub, fileName };
