const request = require("supertest");
const zlib = require("zlib");
const { app } = require("../src/index");
const createRateLimiter = require("../src/middleware/rateLimiter");
const { connectTestDb, disconnectTestDb, clearCollections, registerUser } = require("./helpers");
const { toXhtml } = require("../src/services/export/xhtml");

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  createRateLimiter.resetMemoryStore();
  await clearCollections();
});

const binary = (res, callback) => {
  const chunks = [];
  res.on("data", chunk => chunks.push(chunk));
  res.on("end", () => callback(null, Buffer.concat(chunks)));
};

// Reads a ZIP through its central directory, like an e-reader does.
const unzip = buffer => {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = [];
  for (let i = 0; i < count; i += 1) {
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    const dataStart = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(dataStart, dataStart + size);
    const data = method === 0 ? raw : zlib.inflateRawSync(raw);
    expect(zlib.crc32(data)).toBe(crc);
    files.push({ name, method, text: data.toString("utf8") });
    at += 46 + nameLength;
  }
  return files;
};

describe("EPUB export", () => {
  it("cleans editor HTML into well-formed XHTML", () => {
    expect(toXhtml('<p class="ql-align-center">Hi &nbsp;<b>there<i> you</b></i><br><img src=x onerror=alert(1)></p><script>alert(1)</script><p>a < b & c</p>'))
      .toBe("<p>Hi  <b>there<i> you</i></b><br/></p><p>a &lt; b &amp; c</p>");
    expect(toXhtml("<div>x</div><p>open")).toBe("<p>x</p><p>open</p>");
  });

  it("streams a valid EPUB of every chapter to the author only", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const created = await request(app).post("/api/books").set(author.auth).send({
      title: "Tides & Ravens",
      desc: "A sea story",
      privacy: "public",
      status: "published",
      chapters: [{ title: "Arrival", content: "<p>The <em>first</em> wave.</p>" }, { title: "Storm", content: "<p>Wind &amp; rain</p>" }],
    }).expect(201);

    await request(app).get(`/api/books/${created.body._id}/export.epub`).set(reader.auth).expect(403);
    const res = await request(app).get(`/api/books/${created.body._id}/export.epub`).set(author.auth).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toBe("application/epub+zip");
    expect(res.headers["content-disposition"]).toContain("Tides-Ravens.epub");

    const files = unzip(res.body);
    expect(files[0]).toMatchObject({ name: "mimetype", method: 0, text: "application/epub+zip" });
    const byName = Object.fromEntries(files.map(file => [file.name, file.text]));
    expect(byName["OEBPS/chapter-1.xhtml"]).toContain("<h1>Arrival</h1><p>The <em>first</em> wave.</p>");
    expect(byName["OEBPS/chapter-2.xhtml"]).toContain("<p>Wind &amp; rain</p>");
    expect(byName["OEBPS/nav.xhtml"]).toContain('<a href="chapter-2.xhtml">Storm</a>');
    expect(byName["OEBPS/content.opf"]).toContain("<dc:title>Tides &amp; Ravens</dc:title>");
    expect(byName["OEBPS/content.opf"]).toContain('<itemref idref="c2"/>');
  });
});

describe("PDF export", () => {
  const { toBlocks } = require("../src/services/export/pdf");

  it("turns editor HTML into styled blocks and drops unsafe content", () => {
    const blocks = toBlocks('<h2>Part <b>one</b></h2><p>He said <em>“wait”</em>&nbsp;—</p><script>x()</script><ol><li>a</li><li>b</li></ol><hr><p>漢字 only</p>');
    expect(blocks.map(block => block.type)).toEqual(["h2", "p", "li", "li", "hr", "p"]);
    expect(blocks[5].runs[0].text).toBe(" only"); // characters the print font lacks are dropped
    expect(blocks[1].runs).toEqual([
      { text: "He said ", bold: false, italic: false },
      { text: "“wait”", bold: false, italic: true },
      { text: " —", bold: false, italic: false },
    ]);
    expect(blocks[3]).toMatchObject({ index: 2, ordered: true });
  });

  it("streams a PDF with chapter bookmarks to the author only", async () => {
    const author = await registerUser(app);
    const reader = await registerUser(app);
    const created = await request(app).post("/api/books").set(author.auth).send({
      title: "Tides & Ravens",
      privacy: "public",
      status: "published",
      chapters: [
        { title: "Arrival", content: `<p>The <em>first</em> wave.</p>${"<p>More sea.</p>".repeat(200)}` },
        { title: "Storm", content: "<p>Wind &amp; rain</p>" },
      ],
    }).expect(201);

    await request(app).get(`/api/books/${created.body._id}/export.pdf`).set(reader.auth).expect(403);
    const res = await request(app).get(`/api/books/${created.body._id}/export.pdf`).set(author.auth).buffer(true).parse(binary).expect(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toContain("Tides-Ravens.pdf");
    const text = res.body.toString("latin1");
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text).toContain("/Outlines"); // chapter bookmarks
    expect((text.match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(3);
  });
});
