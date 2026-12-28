// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit tests of state.js, on files kept in memory: reading and writing the
// record, files that are not understood or come from a later version, files
// that cannot be read or put aside and are then left alone, what is unsound
// inside a file, the count of cards started on a day, answers that come
// during a write, and a write that fails and is tried again.
const test = require("node:test");
const assert = require("node:assert/strict");
const State = require("../state.js");

const PATH = "/data/flashcards/state.json";
const sound = { interval: 3, ease: 2.5, due: 120, reps: 2, lapses: 0, first: 100, last: 117 };

// Files kept in memory. write() can be made slow or made to fail.
function files(initial = {}) {
  let store = new Map(Object.entries(initial)), log = [], stamps = 0;
  let io = {
    gate: null,
    failing: null,
    async read(path) {
      log.push("read " + path);
      if (io.unreadable) throw new Error("permission denied");
      return store.has(path) ? store.get(path) : null;
    },
    async write(path, text) {
      log.push("write " + path);
      if (io.gate) await io.gate;
      if (io.failing) throw io.failing;
      store.set(path, text);
    },
    async move(from, to) {
      log.push(`move ${from} ${to}`);
      if (io.stuck) throw new Error("cannot move");
      store.set(to, store.get(from));
      store.delete(from);
    },
    stamp: () => "20261226-12000" + stamps++
  };
  return { io, store, log };
}

test("no file: nothing is known, nothing went wrong, nothing is written", async () => {
  let { io, store, log } = files();
  let state = await new State(PATH, io).load();
  assert.deepEqual([state.loaded, state.cards.size, state.problem, state.get("1/ABCD2345", "f")], [true, 0, null, null]);
  assert.deepEqual(log, ["read " + PATH]);
  assert.equal(store.size, 0);
});

test("what is saved is read back the same", async () => {
  let { io, store } = files();
  let state = await new State(PATH, io).load();
  await state.set("1/ABCD2345", "f", sound);
  await state.set("1/ABCD2345", "b", { ...sound, interval: 0 });
  await state.set("12/ZZZZ9999", "b", sound);
  let again = await new State(PATH, io).load();
  assert.deepEqual(again.get("1/ABCD2345", "f"), sound);
  assert.deepEqual(again.get("1/ABCD2345", "b"), { ...sound, interval: 0 });
  assert.deepEqual([again.get("12/ZZZZ9999", "f"), again.get("12/ZZZZ9999", "b")], [null, sound]);
  assert.equal(again.problem, null);
  let written = JSON.parse(store.get(PATH));
  assert.deepEqual([written.format, Object.keys(written.cards)], [1, ["1/ABCD2345", "12/ZZZZ9999"]]);
  assert.ok(store.get(PATH).endsWith("\n"));
});

test("a state taken back disappears, and the card with its last state", async () => {
  let { io, store } = files();
  let state = await new State(PATH, io).load();
  await state.set("1/ABCD2345", "f", sound);
  await state.set("1/ABCD2345", "b", sound);
  await state.set("1/ABCD2345", "f", null);
  assert.deepEqual(Object.keys(JSON.parse(store.get(PATH)).cards["1/ABCD2345"]), ["b"]);
  await state.set("1/ABCD2345", "b", null);
  assert.deepEqual(JSON.parse(store.get(PATH)).cards, {});
  // Taking back what was never there is harmless.
  await state.set("1/NOPE2345", "f", null);
  assert.equal(state.cards.size, 0);
});

test("a file that is not a state file is put aside, never written over", async () => {
  for (let text of ["{ \"format\": 1, \"cards\": {", "", "null", "[1, 2]", "\"text\"", "{}", "{\"format\": \"1\"}", "{\"format\": 0}"]) {
    let { io, store, log } = files({ [PATH]: text });
    let state = await new State(PATH, io).load();
    assert.deepEqual([state.cards.size, state.loaded], [0, true], text);
    assert.deepEqual(state.problem, { kind: "corrupt", kept: "/data/flashcards/state.corrupt-20261226-120000.json" }, text);
    assert.equal(state.readOnly, false, text);
    assert.equal(store.get(state.problem.kept), text);
    assert.equal(store.has(PATH), false);
    assert.equal(log.filter(line => line.startsWith("write")).length, 0);
    // The record starts afresh beside it.
    await state.set("1/ABCD2345", "f", sound);
    assert.deepEqual(JSON.parse(store.get(PATH)).cards["1/ABCD2345"].f, sound);
    assert.equal(store.get(state.problem.kept), text);
  }
});

test("a file from a newer version is put aside under a name that says so", async () => {
  let text = JSON.stringify({ format: 2, cards: { "1/ABCD2345": { f: sound } }, more: true });
  let { io, store } = files({ [PATH]: text });
  let state = await new State(PATH, io).load();
  assert.deepEqual(state.problem, { kind: "newer", kept: "/data/flashcards/state.newer-20261226-120000.json" });
  assert.equal(store.get(state.problem.kept), text);
  assert.equal(state.cards.size, 0);
});

test("a file that is there but cannot be read is left where it is, and nothing is written during the session", async () => {
  let text = State.serialize(new Map([["1/ABCD2345", { f: sound }]]));
  let { io, store, log } = files({ [PATH]: text });
  io.unreadable = true;
  let state = await new State(PATH, io).load();
  assert.deepEqual([state.problem.kind, state.problem.kept, state.problem.error.message], ["unreadable", null, "permission denied"]);
  assert.deepEqual([state.readOnly, state.loaded, state.cards.size], [true, true, 0]);
  // The session goes on: its answers are kept in memory, and go no further.
  await state.set("1/BBBB2345", "f", sound);
  await state.flush();
  assert.deepEqual(state.get("1/BBBB2345", "f"), sound);
  assert.equal(state.failure, null);
  assert.deepEqual(log, ["read " + PATH]);
  assert.deepEqual([...store.entries()], [[PATH, text]]);
  // Once the file can be read, a new start finds the record as it was.
  io.unreadable = false;
  let again = await new State(PATH, io).load();
  assert.deepEqual([again.problem, again.readOnly, again.get("1/ABCD2345", "f"), again.get("1/BBBB2345", "f")], [null, false, sound, null]);
});

test("a file that cannot be put aside is left where it is, and never written over", async () => {
  for (let [text, kind] of [["garbage", "corrupt"], [JSON.stringify({ format: 2, cards: { "1/ABCD2345": { f: sound } } }), "newer"]]) {
    let { io, store, log } = files({ [PATH]: text });
    io.stuck = true;
    let state = await new State(PATH, io).load();
    assert.deepEqual([state.problem.kind, state.problem.kept, state.problem.error.message], [kind, null, "cannot move"], kind);
    assert.deepEqual([state.readOnly, state.loaded, state.cards.size], [true, true, 0], kind);
    await state.set("1/BBBB2345", "f", sound);
    await state.flush();
    assert.deepEqual(state.get("1/BBBB2345", "f"), sound, kind);
    assert.equal(log.filter(line => line.startsWith("write")).length, 0, kind);
    assert.deepEqual([...store.entries()], [[PATH, text]], kind);
  }
});

test("what is unsound inside a sound file is left out, the rest kept", async () => {
  let text = JSON.stringify({ format: 1, cards: {
    "1/GOOD2345": { f: sound, b: { interval: "x" }, z: sound },
    "1/HALF2345": { f: null, b: { ...sound, ease: 0.5 } },
    "nonsense": { f: sound }, "1/lower": { f: sound }, "/ABCD": { f: sound },
    "1/NONE2345": {}, "1/TEXT2345": "x", "1/LIST2345": [sound]
  } });
  let { io } = files({ [PATH]: text });
  let state = await new State(PATH, io).load();
  assert.equal(state.problem, null);
  assert.deepEqual([...state.cards.keys()], ["1/GOOD2345", "1/HALF2345"]);
  assert.deepEqual(state.cards.get("1/GOOD2345"), { f: sound });
  assert.deepEqual(state.cards.get("1/HALF2345"), { b: { ...sound, ease: 1.3 } });
  assert.equal((await new State(PATH, files({ [PATH]: "{\"format\": 1}" }).io).load()).problem, null);
  assert.equal((await new State(PATH, files({ [PATH]: "{\"format\": 1, \"cards\": []}" }).io).load()).cards.size, 0);
});

test("the cards first answered on a day are counted by library and by side", async () => {
  let { io } = files();
  let state = await new State(PATH, io).load();
  state.set("1/AAAA2345", "f", { ...sound, first: 200 });
  state.set("1/BBBB2345", "f", { ...sound, first: 200 });
  state.set("1/BBBB2345", "b", { ...sound, first: 200 });
  state.set("1/CCCC2345", "f", { ...sound, first: 199 });
  state.set("11/DDDD2345", "f", { ...sound, first: 200 });
  await state.flush();
  assert.deepEqual([state.introduced(1, "f", 200), state.introduced(1, "b", 200), state.introduced(1, "f", 199), state.introduced(11, "f", 200), state.introduced(2, "f", 200)],
    [2, 1, 1, 1, 0]);
});

test("answers that come while the file is being written are written together afterwards", async () => {
  let { io, store, log } = files();
  let state = await new State(PATH, io).load();
  let open;
  io.gate = new Promise(resolve => { open = resolve; });
  let first = state.set("1/AAAA2345", "f", sound);
  let second = state.set("1/BBBB2345", "f", sound);
  let third = state.set("1/CCCC2345", "f", sound);
  assert.equal(first, second);
  assert.equal(second, third);
  assert.equal(store.has(PATH), false);
  open();
  io.gate = null;
  await state.flush();
  assert.deepEqual(Object.keys(JSON.parse(store.get(PATH)).cards), ["1/AAAA2345", "1/BBBB2345", "1/CCCC2345"]);
  // One write was under way, one more took the rest.
  assert.equal(log.filter(line => line.startsWith("write")).length, 2);
  assert.equal(state.writing, null);
  await state.flush();
});

test("a write that fails is reported, and the next one tries again", async () => {
  let { io, store } = files();
  let state = await new State(PATH, io).load();
  io.failing = new Error("disk full");
  await state.set("1/AAAA2345", "f", sound);
  assert.equal(state.failure.message, "disk full");
  assert.equal(store.has(PATH), false);
  io.failing = null;
  await state.set("1/BBBB2345", "f", sound);
  assert.equal(state.failure, null);
  assert.deepEqual(Object.keys(JSON.parse(store.get(PATH)).cards), ["1/AAAA2345", "1/BBBB2345"]);
});

test("a write that failed is tried again when the record is flushed, as it is when Zotero quits", async () => {
  let { io, store, log } = files();
  let writes = () => log.filter(line => line.startsWith("write")).length;
  let state = await new State(PATH, io).load();
  io.failing = new Error("disk full");
  await state.set("1/AAAA2345", "f", sound);
  assert.deepEqual([state.failure.message, writes()], ["disk full", 1]);
  // Still failing: one more try, and the flush settles all the same.
  await state.flush();
  assert.deepEqual([state.failure.message, writes(), store.has(PATH)], ["disk full", 2, false]);
  io.failing = null;
  await state.flush();
  assert.deepEqual([state.failure, writes()], [null, 3]);
  assert.deepEqual(Object.keys(JSON.parse(store.get(PATH)).cards), ["1/AAAA2345"]);
  // Nothing is left to write: nothing is written.
  await state.flush();
  assert.equal(writes(), 3);
});

test("the file is the same whatever the order of the answers", () => {
  let one = new Map([["2/BBBB2345", { f: sound }], ["1/AAAA2345", { b: sound }]]);
  let two = new Map([["1/AAAA2345", { b: sound }], ["2/BBBB2345", { f: sound }]]);
  assert.equal(State.serialize(one), State.serialize(two));
  assert.deepEqual([...State.parse(State.serialize(one)).entries()], [["1/AAAA2345", { b: sound }], ["2/BBBB2345", { f: sound }]]);
});
