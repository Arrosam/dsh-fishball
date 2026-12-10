/**
 * Question card context, detail and images (the lead's requirements C1 and C3, 2026-12-10), black box over the
 * public exports only: ask_user's execute (toolFor), list(), the answer / withdraw flows, the routes on a fake
 * Fetch registry (GET /api/fishball/asks/image), QUESTION_PARAMETERS, questionSchema, PERSONA_ROLE and
 * QUESTION_CARD.description. Requirements:
 * - optional top-level `context` (Markdown) and per-question `detail` (Markdown), kept on the stored and listed
 *   card; caps refused, not truncated: context 4000, detail 2000 characters ("<path>: at most N characters"); a
 *   non-string is "<path>: must be a string when given";
 * - optional `images: [{path, caption?}]`: an absolute path to an existing regular file whose magic bytes are
 *   PNG, JPEG, GIF or WebP (the extension does not matter), at most 10 MB, at most 6 images; core keeps a copy in
 *   its imageDirectory; every problem names its index; nothing is filed (and no copy is left) on a refusal;
 * - in context image n is placed as ![…](image:n); a reference without images[n-1] is
 *   "context: image:n has no images[n-1]"; context is not rewritten;
 * - list(): `context` and `images: [{url, width, height, caption?}]` only when given, `detail` per question only
 *   when given; url "api/fishball/asks/image?card=<encoded cardId>&n=<n>"; width/height from the header;
 * - GET image ?card&n (owner-only, like the other routes): the copy's bytes, the sniffed content type,
 *   x-content-type-options: nosniff, cache-control with "private"; 404 for an unknown card, n out of range or not a
 *   number, a settled card (answered and delivered, or withdrawn), or a missing copy; a settling card's copies are
 *   deleted;
 * - older stored records without these fields stay valid (questionSchema.parse);
 * - the persona and the tool description mention context, detail and images (image:n); the persona no longer says
 *   "file each as a one-line card row".
 *
 * Techniques: EP (CARD-EP-*: the value partitions of each field; image formats; invalid files), BVA (CARD-BVA-*:
 * context 4000/4001, detail 2000/2001, images 6/7, size 10 MB / +1 byte, n 0 / count / count+1 / 7), DT
 * (CARD-DT-01: several problems in one call; CARD-DT-02: the image route's request → status), ST (CARD-ST-*: the
 * card's images through file → partial withdraw / answer → delivered / withdrawn → restart).
 *
 * Level: integration (the real question cards over a real dsh-storage-domain table, image files in the world's
 * temporary root, the routes over a fake Fetch registry with real Request / Response objects).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { until } from 'fishball-test-helpers/wait'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { FIXTURE, ROUTE, SUBJECT, WAIT } from './constants.mjs'
import { AdmittingManager, routesFor, row, sendAnswers, worldFor } from './world.mjs'
import { JPEG_SOF, MIME, bmp, gif, jpeg, png, webpVp8, webpVp8l, webpVp8x } from './images.mjs'

/** The requirements' values (C1); one row checks core's QUESTION_CARD.limits publishes the same. */
const LIMIT = Object.freeze({ contextChars: 4000, detailChars: 2000, maxImages: 6, maxImageBytes: 10 * 1024 * 1024 })
const RULE = Object.freeze({
  lead: 'ask_user: invalid arguments.',
  separator: '; ',
  atMost: (n) => 'at most ' + n + ' characters',
  string: 'must be a string when given',
  notImage: 'must be an absolute path to a PNG, JPEG, GIF or WebP file',
  tooLarge: 'file is larger than 10 MB',
  noImage: (n) => 'image:' + n + ' has no images[' + (n - 1) + ']',
})
const problem = (p, rule) => p + ': ' + rule
const IMG = Object.freeze({
  url: (cardId, n) => 'api/fishball/asks/image?card=' + encodeURIComponent(cardId) + '&n=' + n,
  nosniff: Object.freeze(['x-content-type-options', 'nosniff']),
  cacheControl: 'cache-control',
  private: 'private',
  ref: (n, alt = 'FBTEST shot ' + n) => '![' + alt + '](image:' + n + ')',
})
const PERSONA = Object.freeze({ words: Object.freeze(['context', 'detail', 'image:']), gone: 'file each as a one-line card row' })
const DESCRIPTION_WORDS = Object.freeze(['context', 'detail', 'images', 'image:'])
const Q = FIXTURE.question
const QS = [Q.bare]
const ID = Object.freeze({
  ep01: 'CARD-EP-01', ep02: 'CARD-EP-02', ep03: 'CARD-EP-03', ep04: 'CARD-EP-04', ep05: 'CARD-EP-05', ep06: 'CARD-EP-06', ep07: 'CARD-EP-07',
  bva01: 'CARD-BVA-01', bva02: 'CARD-BVA-02', bva03: 'CARD-BVA-03', bva04: 'CARD-BVA-04',
  dt01: 'CARD-DT-01', dt02: 'CARD-DT-02', st01: 'CARD-ST-01', st02: 'CARD-ST-02', st03: 'CARD-ST-03', st04: 'CARD-ST-04', st05: 'CARD-ST-05',
  persona: 'CARD-PROMPT-EP-01', store: 'CARD-STORE-EP-01', storeSt: 'CARD-STORE-ST-01',
})
/** Fixture images by format, of known size (width ≠ height, values over 255 where the field is wider than a byte). */
const FORMATS = Object.freeze([
  ['PNG', () => png(257, 2), 257, 2, MIME.png],
  ['GIF', () => gif(300, 5), 300, 5, MIME.gif],
  ['JPEG baseline (SOF0)', () => jpeg(513, 7, JPEG_SOF.baseline), 513, 7, MIME.jpeg],
  ['JPEG progressive (SOF2)', () => jpeg(640, 480, JPEG_SOF.progressive), 640, 480, MIME.jpeg],
  ['WebP VP8', () => webpVp8(401, 9), 401, 9, MIME.webp],
  ['WebP VP8L', () => webpVp8l(1025, 3), 1025, 3, MIME.webp],
  ['WebP VP8X', () => webpVp8x(5000, 2), 5000, 2, MIME.webp],
])

// ------------------------------------------------------------------------------------ harness

/** Every regular file below `dir` (none when it does not exist). */
function filesIn(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name))
}
/** Writes `bytes` as `name` in the world's source folder (not the image store); answers its absolute path. */
function source(w, name, bytes) {
  const dir = path.join(w.root, 'fbtest-sources')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, bytes)
  return file
}
/** ask_user with `input` files a card; answers its cardId. */
async function filed(w, input) {
  const result = await w.file(input)
  assert.equal(typeof result?.cardId, 'string', 'ask_user filed no card')
  return result.cardId
}
/** The listed card `cardId`. */
const cardOf = (w, cardId) => w.questions.list().find((c) => c.cardId === cardId)
/**
 * ask_user with `input` is refused: a TypeError framed as the requirement says, whose message holds every
 * `expected` text; nothing is filed and no image copy is left in the image store.
 */
async function refused(w, input, expected) {
  const before = w.questions.list().map((c) => c.cardId)
  await assert.rejects(w.file(input), (error) => {
    assert.ok(error instanceof TypeError, 'not a TypeError: ' + error?.message)
    assert.ok(error.message.startsWith(RULE.lead), 'message: ' + error.message)
    for (const text of expected) assert.ok(text instanceof RegExp ? text.test(error.message) : error.message.includes(text), 'missing ' + text + ' in: ' + error.message)
    return true
  })
  assert.deepEqual(w.questions.list().map((c) => c.cardId), before, 'a card was filed')
  assert.deepEqual(filesIn(w.imageDir), [], 'an image copy was left')
}
/** The image route of a fresh registry over the world's current service. */
async function imageRoute(t, w) {
  const r = await routesFor(w.questions)
  t.after(() => r.dispose())
  const route = r.routes.get(ROUTE.image)
  assert.ok(route, 'no image route registered')
  return {
    route,
    /** GET ?card&n (each omitted when undefined): answers {status, headers, bytes}. */
    async get(card, n) {
      const query = new URLSearchParams()
      if (card !== undefined) query.set('card', card)
      if (n !== undefined) query.set('n', String(n))
      const response = await route.fetch(new Request(FIXTURE.origin + ROUTE.image + '?' + query, { method: ROUTE.get }))
      return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) }
    },
  }
}
const images = (...paths) => paths.map((p) => ({ path: p }))
/**
 * The image store module (createImageStore, readImages) and one image read as filing reads it, with its bytes;
 * the source file lives in a temporary folder removed after `t`.
 */
async function storeFixture(t) {
  const dirs = new TempDirsHelper()
  t.after(() => dirs.removeAll())
  const root = dirs.make(FIXTURE.tempPrefix)
  const mod = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'images.js'))
  const bytes = png(3, 2)
  const file = path.join(root, 'a.png')
  fs.writeFileSync(file, bytes)
  const read = await mod.readImages(images(file))
  assert.deepEqual(read.problems, [], 'harness: the fixture image was refused')
  return { mod, root, bytes, images: read.images }
}
/** An image store created without a directory: no copy is kept (C3 fix, 2026-12-11). */
const STORE = Object.freeze({
  cardId: 'fbtest-store-card',
  ns: Object.freeze([1, LIMIT.maxImages]),
  /** createImageStore called with no argument and with an explicit undefined (one partition of JS). */
  noDirectory: Object.freeze([['no argument', (m) => m.createImageStore()], ['undefined', (m) => m.createImageStore(undefined)]]),
})
/**
 * A delivered card's images: 404 for every n and no copy left. Settling follows DSH's admission asynchronously,
 * so the harness waits (bounded by WAIT.settleMs, never an oracle) before the asserts.
 */
async function settledAfterDelivery(w, r, cardId, ns) {
  const gone = async () => filesIn(w.imageDir).length === 0 && (await Promise.all(ns.map((n) => r.get(cardId, n)))).every((x) => x.status === ROUTE.status.notFound)
  await until(gone, WAIT.settleMs)
  for (const n of ns) assert.equal((await r.get(cardId, n)).status, ROUTE.status.notFound, 'settled card, n=' + n)
  assert.deepEqual(filesIn(w.imageDir), [], 'copies left after the card settled')
}

export function registerCardContentCases() {
  // ============================================================== the published limits and schema
  row(ID.ep01, 'limits', 'QUESTION_CARD.limits are the requirements\' caps: context 4000, detail 2000, 6 images, 10 MB', async () => {
    const { QUESTION_CARD } = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'constants.js'))
    assert.deepEqual({ ...QUESTION_CARD.limits }, LIMIT)
  })
  row(ID.ep01, 'schema', 'QUESTION_PARAMETERS: top-level optional context (string) and images (array of {path, caption?}), additionalProperties false; each question has an optional detail (string)', async () => {
    const { QUESTION_PARAMETERS: s } = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'))
    assert.equal(s.additionalProperties, false)
    assert.equal(s.properties.context?.type, 'string')
    assert.equal(s.properties.images?.type, 'array')
    assert.ok(s.properties.images.items?.properties?.path, 'images[] has no path')
    assert.ok(s.properties.images.items?.properties?.caption, 'images[] has no caption')
    assert.equal(s.properties.questions.items.properties.detail?.type, 'string')
    for (const field of ['context', 'images']) assert.ok(!(s.required ?? []).includes(field), field + ' is required')
    assert.ok(!(s.properties.questions.items.required ?? []).includes('detail'), 'detail is required')
  })

  // ============================================================== context and detail
  row(ID.ep02, 'given', 'context and a detail are kept verbatim on the listed card and question; a question without detail has none', async (t) => {
    const w = await worldFor(t)
    const context = '## FBTEST Why\n\n- **staging** is red\n- see `log.txt`'
    const detail = '| a | b |\n|---|---|\n| 1 | 2 |'
    const cardId = await filed(w, { context, questions: [{ ...Q.headed, detail }, Q.bare] })
    const card = cardOf(w, cardId)
    assert.equal(card.context, context)
    assert.equal(card.questions[0].detail, detail)
    assert.equal(Object.hasOwn(card.questions[1], 'detail'), false)
    assert.equal(Object.hasOwn(card, 'images'), false, 'images listed without being given')
  })
  row(ID.ep02, 'absent', 'a card filed without context, detail or images lists none of them', async (t) => {
    const w = await worldFor(t)
    const card = cardOf(w, await w.ask(Q.bare))
    for (const field of ['context', 'images']) assert.equal(Object.hasOwn(card, field), false, field)
    assert.equal(Object.hasOwn(card.questions[0], 'detail'), false)
  })
  for (const [label, chars, field, ok] of [
    ['context 1 char', 1, 'context', true],
    ['context at the cap (4000)', LIMIT.contextChars, 'context', true],
    ['context at the cap in CJK characters (4000)', LIMIT.contextChars, 'context', true, '字'],
    ['context one over (4001)', LIMIT.contextChars + 1, 'context', false],
    ['detail at the cap (2000)', LIMIT.detailChars, 'detail', true],
    ['detail at the cap in CJK characters (2000)', LIMIT.detailChars, 'detail', true, '字'],
    ['detail one over (2001)', LIMIT.detailChars + 1, 'detail', false],
  ].map(([l, n, f, o, ch = 'x']) => [l, ch.repeat(n), f, o])) {
    row(ID.bva01, label, `${label} → ${ok ? 'filed, kept whole' : 'refused, not truncated'}`, async (t) => {
      const w = await worldFor(t)
      // detail on the second question, so the problem's index is observable.
      const input = field === 'context' ? { context: chars, questions: QS } : { questions: [Q.headed, { ...Q.bare, detail: chars }] }
      if (!ok) {
        const p = field === 'context' ? 'context' : 'questions[1].detail'
        await refused(w, input, [problem(p, RULE.atMost(field === 'context' ? LIMIT.contextChars : LIMIT.detailChars))])
        return
      }
      const card = cardOf(w, await filed(w, input))
      assert.equal(field === 'context' ? card.context : card.questions[1].detail, chars)
    })
  }
  for (const [label, value] of [['a number', 7], ['an object', { text: 'x' }], ['an array', ['x']], ['a boolean', true]]) {
    row(ID.ep03, 'context ' + label, `context as ${label} → "context: ${RULE.string}"`, async (t) => {
      const w = await worldFor(t)
      await refused(w, { context: value, questions: QS }, [problem('context', RULE.string)])
    })
    row(ID.ep03, 'detail ' + label, `questions[0].detail as ${label} → "questions[0].detail: ${RULE.string}"`, async (t) => {
      const w = await worldFor(t)
      await refused(w, { questions: [{ ...Q.bare, detail: value }] }, [problem('questions[0].detail', RULE.string)])
    })
  }

  // ============================================================== images: formats, list and route
  for (const [label, bytes, width, height, type] of FORMATS) {
    row(ID.ep04, label, `a ${label} image (${width}×${height}) is filed; listed with its url and size; GET image serves the same bytes as ${type}, nosniff, private`, async (t) => {
      const w = await worldFor(t)
      const data = bytes()
      const cardId = await filed(w, { questions: QS, images: images(source(w, 'shot', data)) })
      assert.deepEqual(cardOf(w, cardId).images, [{ url: IMG.url(cardId, 1), width, height }])
      const r = await imageRoute(t, w)
      const reply = await r.get(cardId, 1)
      assert.equal(reply.status, ROUTE.status.ok)
      assert.equal(reply.headers.get(ROUTE.contentType), type)
      assert.equal(reply.headers.get(IMG.nosniff[0]), IMG.nosniff[1])
      assert.ok((reply.headers.get(IMG.cacheControl) ?? '').includes(IMG.private), 'cache-control: ' + reply.headers.get(IMG.cacheControl))
      assert.ok(reply.bytes.equals(data), 'served bytes differ from the file')
    })
  }
  for (const [label, name, bytes, type] of [['PNG bytes named .txt', 'shot.txt', png(4, 3), MIME.png], ['GIF bytes named .png', 'shot.png', gif(4, 3), MIME.gif], ['JPEG bytes with no extension', 'shot', jpeg(4, 3), MIME.jpeg]]) {
    row(ID.ep04, label, `${label}: the type comes from the magic bytes → filed, served as ${type}`, async (t) => {
      const w = await worldFor(t)
      const cardId = await filed(w, { questions: QS, images: images(source(w, name, bytes)) })
      assert.deepEqual(cardOf(w, cardId).images, [{ url: IMG.url(cardId, 1), width: 4, height: 3 }])
      assert.equal((await (await imageRoute(t, w)).get(cardId, 1)).headers.get(ROUTE.contentType), type)
    })
  }
  row(ID.ep04, 'order and captions', 'three images are listed in input order; caption only on those given one; context is kept verbatim with its image:n references', async (t) => {
    const w = await worldFor(t)
    const context = 'FBTEST ' + IMG.ref(2, 'The banner covers Pay') + ' and ' + IMG.ref(1)
    const input = { context, questions: QS, images: [
      { path: source(w, 'a.png', png(10, 1)), caption: 'FBTEST first' },
      { path: source(w, 'b.gif', gif(20, 2)) },
      { path: source(w, 'c.jpg', jpeg(30, 3)), caption: 'FBTEST third' },
    ] }
    const cardId = await filed(w, input)
    const card = cardOf(w, cardId)
    assert.equal(card.context, context)
    assert.deepEqual(card.images, [
      { url: IMG.url(cardId, 1), width: 10, height: 1, caption: 'FBTEST first' },
      { url: IMG.url(cardId, 2), width: 20, height: 2 },
      { url: IMG.url(cardId, 3), width: 30, height: 3, caption: 'FBTEST third' },
    ])
    const r = await imageRoute(t, w)
    for (const [n, type] of [[1, MIME.png], [2, MIME.gif], [3, MIME.jpeg]]) assert.equal((await r.get(cardId, n)).headers.get(ROUTE.contentType), type)
  })
  row(ID.ep04, 'url encoding', 'a listed image url is page-relative (no leading slash) and encodes the cardId', async (t) => {
    const w = await worldFor(t)
    const cardId = await filed(w, { questions: QS, images: images(source(w, 'a.png', png(2, 2))) })
    const { url } = cardOf(w, cardId).images[0]
    assert.equal(url, IMG.url(cardId, 1))
    assert.ok(!url.startsWith('/'))
  })
  row(ID.ep04, 'unreferenced', 'images that context does not reference (or with no context) are filed', async (t) => {
    const w = await worldFor(t)
    const cardId = await filed(w, { context: 'FBTEST ' + IMG.ref(2), questions: QS, images: images(source(w, 'a.png', png(2, 2)), source(w, 'b.png', png(3, 3)), source(w, 'c.png', png(4, 4))) })
    assert.equal(cardOf(w, cardId).images.length, 3)
  })

  // ============================================================== image refusals
  /** Each row: images[1] is the case, images[0] a valid PNG (so the index is observable and no copy may be left). */
  for (const [label, entryOf, expected] of [
    ['relative path', () => ({ path: 'fbtest/shot.png' }), [problem('images[1].path', RULE.notImage)]],
    ['a text file named .png', (w) => ({ path: source(w, 'notes.png', 'FBTEST just text\n') }), [problem('images[1].path', RULE.notImage)]],
    ['a BMP image', (w) => ({ path: source(w, 'old.bmp', bmp(4, 4)) }), [problem('images[1].path', RULE.notImage)]],
    ['an empty file', (w) => ({ path: source(w, 'empty.png', Buffer.alloc(0)) }), ['images[1].path']],
    ['a missing file', (w) => ({ path: path.join(w.root, 'fbtest-missing.png') }), ['images[1].path']],
    ['a directory', (w) => ({ path: (fs.mkdirSync(path.join(w.root, 'fbtest-dir.png')), path.join(w.root, 'fbtest-dir.png')) }), ['images[1].path']],
    ['a bare string entry', (w) => source(w, 'b.png', png(2, 2)), ['images[1]']],
    ['null entry', () => null, ['images[1]']],
    ['an entry without path', () => ({ caption: 'FBTEST' }), ['images[1].path']],
    ['a numeric path', () => ({ path: 7 }), ['images[1].path']],
    ['a numeric caption', (w) => ({ path: source(w, 'b.png', png(2, 2)), caption: 7 }), ['images[1].caption']],
  ]) {
    row(ID.ep05, label, `images[1] is ${label} → refused naming ${expected.join(' / ')}; nothing filed, no copy left`, async (t) => {
      const w = await worldFor(t)
      await refused(w, { questions: QS, images: [{ path: source(w, 'ok.png', png(2, 2)) }, entryOf(w)] }, expected)
    })
  }
  for (const [label, value] of [['an object', { path: '/tmp/x.png' }], ['a string', '/tmp/x.png'], ['a number', 1]]) {
    row(ID.ep05, 'images ' + label, `images as ${label} → refused naming "images:"`, async (t) => {
      const w = await worldFor(t)
      await refused(w, { questions: QS, images: value }, ['images: '])
    })
  }

  // ============================================================== BVA: count and size
  for (const count of [LIMIT.maxImages, LIMIT.maxImages + 1]) {
    const ok = count <= LIMIT.maxImages
    row(ID.bva02, count + ' images', `${count} images → ${ok ? 'filed, all listed in order' : 'refused under images'}`, async (t) => {
      const w = await worldFor(t)
      const list = Array.from({ length: count }, (_, i) => ({ path: source(w, 'i' + i + '.png', png(i + 1, 1)) }))
      if (!ok) return refused(w, { questions: QS, images: list }, [/images(\[6\])?[.:\[ ]/])
      const cardId = await filed(w, { questions: QS, images: list })
      assert.deepEqual(cardOf(w, cardId).images.map((i) => [i.url, i.width]), list.map((_, i) => [IMG.url(cardId, i + 1), i + 1]))
    })
  }
  for (const [label, size, ok] of [['exactly 10 MB', LIMIT.maxImageBytes, true], ['10 MB + 1 byte', LIMIT.maxImageBytes + 1, false]]) {
    row(ID.bva03, label, `a ${size}-byte PNG at images[0] → ${ok ? 'filed, served whole' : '"images[0].path: ' + RULE.tooLarge + '"'}`, async (t) => {
      const w = await worldFor(t)
      const data = png(3, 2, { padTo: size })
      assert.equal(data.length, size, 'fixture size')
      const input = { questions: QS, images: images(source(w, 'big.png', data)) }
      if (!ok) return refused(w, input, [problem('images[0].path', RULE.tooLarge)])
      const cardId = await filed(w, input)
      assert.deepEqual(cardOf(w, cardId).images, [{ url: IMG.url(cardId, 1), width: 3, height: 2 }])
      const reply = await (await imageRoute(t, w)).get(cardId, 1)
      assert.equal(reply.status, ROUTE.status.ok)
      assert.equal(reply.bytes.length, size)
    })
  }

  // ============================================================== image:n references
  for (const [label, refs, count, expected] of [
    ['image:2 of 2', [1, 2], 2, null],
    ['image:3 of 2', [1, 3], 2, problem('context', RULE.noImage(3))],
    ['image:1 with no images', [1], 0, problem('context', RULE.noImage(1))],
    ['image:7 of 6', [7], 6, problem('context', RULE.noImage(7))],
  ]) {
    row(ID.bva04, label, `context references ${refs.map((n) => 'image:' + n).join(', ')} with ${count} image(s) → ${expected ?? 'filed'}`, async (t) => {
      const w = await worldFor(t)
      const input = { context: refs.map((n) => IMG.ref(n)).join('\n'), questions: QS }
      if (count > 0) input.images = Array.from({ length: count }, (_, i) => ({ path: source(w, 'r' + i + '.png', png(2, 2)) }))
      if (expected) return refused(w, input, [expected])
      assert.equal(cardOf(w, await filed(w, input)).context, input.context)
    })
  }

  // ============================================================== DT: several problems in one call
  row(ID.dt01, 'every problem listed', 'context one over, detail not a string, a relative image and a dangling image:2 in one call → every problem listed ("; "), nothing filed', async (t) => {
    const w = await worldFor(t)
    await refused(w, {
      context: 'y'.repeat(LIMIT.contextChars + 1) + IMG.ref(2),
      questions: [{ ...Q.bare, detail: 5 }],
      images: [{ path: 'relative.png' }],
    }, [problem('context', RULE.atMost(LIMIT.contextChars)), problem('questions[0].detail', RULE.string), problem('images[0].path', RULE.notImage), problem('context', RULE.noImage(2)), RULE.separator])
  })

  // ============================================================== DT: the image route
  row(ID.dt02, 'owner-only like events', 'GET image is registered like the other owner-only routes (same options apart from path, methods and handler)', async (t) => {
    const w = await worldFor(t)
    const r = await routesFor(w.questions)
    t.after(() => r.dispose())
    const rest = (route) => Object.fromEntries(Object.entries(route ?? {}).filter(([k, v]) => !['path', 'methods', 'fetch'].includes(k) && typeof v !== 'function'))
    assert.deepEqual(rest(r.routes.get(ROUTE.image)), rest(r.routes.get(ROUTE.events)))
  })
  for (const [label, card, n] of [
    ['unknown card', FIXTURE.unknownCard, 1],
    ['n = 0', null, 0],
    ['n = count + 1 (3 of 2)', null, 3],
    ['n = 7', null, 7],
    ['n not a number', null, 'abc'],
    ['n = -1', null, -1],
    ['n = 1.5', null, '1.5'],
    ['no n', null, undefined],
    ['no card', undefined, 1],
  ]) {
    row(ID.dt02, label, `GET image with ${label} → 404`, async (t) => {
      const w = await worldFor(t)
      const cardId = await filed(w, { questions: QS, images: images(source(w, 'a.png', png(2, 2)), source(w, 'b.png', png(3, 3))) })
      const r = await imageRoute(t, w)
      assert.equal((await r.get(cardId, 2)).status, ROUTE.status.ok, 'n = count is served')
      assert.equal((await r.get(card === null ? cardId : card, n)).status, ROUTE.status.notFound)
    })
  }
  row(ID.dt02, 'card without images', 'GET image n=1 of a pending card filed without images → 404', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask(Q.bare)
    assert.equal((await (await imageRoute(t, w)).get(cardId, 1)).status, ROUTE.status.notFound)
  })
  row(ID.dt02, 'copy missing', 'GET image whose stored copy was removed from the image store → 404, not 500', async (t) => {
    const w = await worldFor(t)
    const cardId = await filed(w, { questions: QS, images: images(source(w, 'a.png', png(2, 2))) })
    const copies = filesIn(w.imageDir)
    assert.ok(copies.length > 0, 'no copy kept in imageDirectory')
    for (const file of copies) fs.rmSync(file)
    assert.equal((await (await imageRoute(t, w)).get(cardId, 1)).status, ROUTE.status.notFound)
  })

  // ============================================================== ST: the copy and the card's life
  row(ID.st01, 'original changed / deleted', 'after filing, overwriting the original serves the filed bytes; deleting it still serves them; the listed size stays', async (t) => {
    const w = await worldFor(t)
    const data = png(12, 5)
    const file = source(w, 'a.png', data)
    const cardId = await filed(w, { questions: QS, images: images(file) })
    assert.ok(filesIn(w.imageDir).length > 0, 'no copy in imageDirectory')
    const r = await imageRoute(t, w)
    fs.writeFileSync(file, gif(99, 99))
    let reply = await r.get(cardId, 1)
    assert.ok(reply.bytes.equals(data), 'served the changed original')
    assert.equal(reply.headers.get(ROUTE.contentType), MIME.png)
    fs.rmSync(file)
    reply = await r.get(cardId, 1)
    assert.equal(reply.status, ROUTE.status.ok)
    assert.ok(reply.bytes.equals(data))
    assert.deepEqual(cardOf(w, cardId).images, [{ url: IMG.url(cardId, 1), width: 12, height: 5 }])
  })
  row(ID.st02, 'withdraw one → withdraw rest', 'a 2-question card with an image: withdrawing one question keeps the image served; withdrawing the other settles it → 404 and its copies are deleted', async (t) => {
    const w = await worldFor(t)
    const cardId = await filed(w, { questions: [Q.headed, Q.bare], images: images(source(w, 'a.png', png(2, 2))) })
    const r = await imageRoute(t, w)
    await w.withdraw(cardId, [Q.headed.id])
    assert.equal((await r.get(cardId, 1)).status, ROUTE.status.ok)
    assert.ok(filesIn(w.imageDir).length > 0)
    await w.withdraw(cardId)
    assert.equal((await r.get(cardId, 1)).status, ROUTE.status.notFound)
    assert.deepEqual(filesIn(w.imageDir), [], 'copies left after the card settled')
  })
  row(ID.st03, 'answer → delivered', 'a card with images answered in two sends: served while any question is pending or the answer is not yet delivered; the last delivery settles it → 404, copies deleted', async (t) => {
    const agent = new AdmittingManager()
    const w = await worldFor(t, { agent })
    const cardId = await filed(w, { context: IMG.ref(1), questions: [Q.headed, Q.bare], images: images(source(w, 'a.png', png(2, 2)), source(w, 'b.webp', webpVp8l(5, 5))) })
    const r = await imageRoute(t, w)
    await sendAnswers(w, agent, [{ cardId, answers: [{ id: Q.headed.id, selected: ['Stable'] }] }])
    assert.equal((await r.get(cardId, 2)).status, ROUTE.status.ok, 'partly answered card')
    const message = await sendAnswers(w, agent, [{ cardId, answers: [{ id: Q.bare.id, selected: [], custom: FIXTURE.text }] }], { admit: false })
    assert.equal((await r.get(cardId, 1)).status, ROUTE.status.ok, 'answered but not delivered')
    await agent.admit(message)
    assert.equal(cardOf(w, cardId), undefined, 'harness: the delivered card is still listed')
    await settledAfterDelivery(w, r, cardId, [1, 2])
  })
  row(ID.st03, 'one send → delivered', 'a 1-question card with an image answered and delivered in one send → 404, copies deleted', async (t) => {
    const agent = new AdmittingManager()
    const w = await worldFor(t, { agent })
    const cardId = await filed(w, { questions: [Q.bare], images: images(source(w, 'a.png', png(2, 2))) })
    const r = await imageRoute(t, w)
    await sendAnswers(w, agent, [{ cardId, answers: [{ id: Q.bare.id, selected: [], custom: FIXTURE.text }] }])
    assert.equal(cardOf(w, cardId), undefined, 'harness: the delivered card is still listed')
    await settledAfterDelivery(w, r, cardId, [1])
  })
  row(ID.st04, 'two cards', 'two cards with images: settling one deletes only its copies; the other is still served whole', async (t) => {
    const w = await worldFor(t)
    const keep = png(7, 7)
    const first = await filed(w, { questions: [Q.headed], images: images(source(w, 'a.png', png(2, 2))) })
    const second = await filed(w, { questions: [Q.bare], images: images(source(w, 'b.png', keep)) })
    const r = await imageRoute(t, w)
    const before = filesIn(w.imageDir).length
    await w.withdraw(first)
    assert.equal((await r.get(first, 1)).status, ROUTE.status.notFound)
    const reply = await r.get(second, 1)
    assert.equal(reply.status, ROUTE.status.ok)
    assert.ok(reply.bytes.equals(keep))
    assert.ok(filesIn(w.imageDir).length > 0 && filesIn(w.imageDir).length < before, 'copies: ' + before + ' → ' + filesIn(w.imageDir).length)
  })
  row(ID.st05, 'restart', 'after a restart the card still lists its context, detail and images and the image is served', async (t) => {
    const w = await worldFor(t)
    const data = jpeg(33, 44)
    const input = { context: 'FBTEST ' + IMG.ref(1), questions: [{ ...Q.bare, detail: 'FBTEST detail' }], images: [{ path: source(w, 'a.jpg', data), caption: 'FBTEST cap' }] }
    const cardId = await filed(w, input)
    const listed = cardOf(w, cardId)
    await w.restart()
    assert.deepEqual(cardOf(w, cardId), listed)
    const reply = await (await imageRoute(t, w)).get(cardId, 1)
    assert.equal(reply.status, ROUTE.status.ok)
    assert.ok(reply.bytes.equals(data))
  })

  // ============================================================== the image store without a directory
  for (const [label, make] of STORE.noDirectory) {
    row(ID.store, 'no directory, ' + label, 'createImageStore with ' + label + ': read(cardId, n) resolves undefined for n ' + STORE.ns.join(', ') + '; remove and prune are no-ops; save(cardId, images) rejects with an Error that is not a TypeError, and read is still undefined after it', async (t) => {
      const { mod, images: read } = await storeFixture(t)
      const store = make(mod)
      for (const n of STORE.ns) assert.equal(await store.read(STORE.cardId, n), undefined, 'read n=' + n)
      await assert.doesNotReject(async () => { await store.remove(STORE.cardId) }, 'remove')
      await assert.doesNotReject(async () => { await store.prune(new Set([STORE.cardId])) }, 'prune')
      await assert.rejects(store.save(STORE.cardId, read), (error) => {
        assert.ok(error instanceof Error, 'not an Error: ' + error)
        assert.ok(!(error instanceof TypeError), 'a TypeError (a crash, not a clear refusal): ' + error.message)
        assert.ok(error.message.trim().length > 0, 'no message')
        return true
      })
      assert.equal(await store.read(STORE.cardId, 1), undefined, 'a refused save kept a copy')
    })
  }
  row(ID.storeSt, 'with a directory', 'createImageStore(directory): save(cardId, images) then read(cardId, 1) answers the same bytes (unchanged)', async (t) => {
    const { mod, root, bytes, images: read } = await storeFixture(t)
    const store = mod.createImageStore(path.join(root, FIXTURE.dirs.images))
    await store.save(STORE.cardId, read)
    const copy = await store.read(STORE.cardId, 1)
    assert.ok(copy && Buffer.from(copy).equals(bytes), 'read answered other bytes')
  })

  // ============================================================== older records
  row(ID.ep06, 'older records', 'questionSchema.parse accepts a stored card record with context, detail and images, and the same record without them', async (t) => {
    const w = await worldFor(t)
    const cardId = await filed(w, { context: IMG.ref(1), questions: [{ ...Q.bare, detail: 'FBTEST d' }], images: [{ path: source(w, 'a.png', png(2, 2)), caption: 'c' }] })
    const record = storedRecord(path.join(w.root, FIXTURE.dirs.domain), cardId)
    assert.ok(record, 'the stored record of the card was not found in the table files')
    const { questionSchema } = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'))
    assert.doesNotThrow(() => questionSchema.parse(structuredClone(record)))
    const older = structuredClone(record)
    delete older.context
    delete older.images
    for (const q of older.questions ?? []) delete q.detail
    assert.doesNotThrow(() => questionSchema.parse(older))
  })

  // ============================================================== C3: the prompt
  row(ID.persona, 'persona', 'PERSONA_ROLE names context, detail and image:n placement; it no longer says "file each as a one-line card row"', async () => {
    const { PERSONA_ROLE } = await importBound(SUBJECT.persona)
    const text = (Array.isArray(PERSONA_ROLE) ? PERSONA_ROLE : [PERSONA_ROLE]).join('\n')
    for (const word of PERSONA.words) assert.ok(text.includes(word), 'persona lacks ' + word)
    assert.ok(!text.includes(PERSONA.gone), 'persona still says ' + PERSONA.gone)
  })
  row(ID.persona, 'tool description', 'QUESTION_CARD.description names context, detail, images and image:n', async () => {
    const { QUESTION_CARD } = await importBound(path.join(SUBJECT.packageDir, 'src', 'asks', 'constants.js'))
    for (const word of DESCRIPTION_WORDS) assert.ok(QUESTION_CARD.description.includes(word), 'description lacks ' + word)
  })
}

/** The JSON object holding `cardId` as its cardId (or id) and a questions array, anywhere in the table's files. */
function storedRecord(dir, cardId) {
  const find = (value) => {
    if (value === null || typeof value !== 'object') return undefined
    if (!Array.isArray(value) && Array.isArray(value.questions) && Object.values(value).includes(cardId)) return value
    for (const v of Object.values(value)) { const hit = find(v); if (hit) return hit }
    return undefined
  }
  for (const file of filesIn(dir)) {
    let parsed
    try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { continue }
    const hit = find(parsed)
    if (hit) return hit
  }
  return undefined
}
