// SPDX-License-Identifier: AGPL-3.0-or-later
// Unit tests of scheduler.js: the day and its change at four in the morning,
// on the days the clocks change as on the others, the intervals each answer
// gives to a new, known, late or forgotten card, the bounds of the ease and
// of the interval, and the mending of a state read from a file.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../scheduler.js");

const at = (...parts) => new Date(...parts).getTime();
// Run a test on the clock of a given place: days are counted in local time,
// and the clocks do not change on the same days everywhere, nor at all in
// some places.
const inZone = (zone, run) => {
  let own = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); }
  finally {
    if (own === undefined) delete process.env.TZ;
    else process.env.TZ = own;
  }
};

test("a day begins at four in the morning, local time", () => {
  let evening = S.today(at(2026, 11, 26, 23, 30));
  assert.equal(S.today(at(2026, 11, 27, 0, 30)), evening);
  assert.equal(S.today(at(2026, 11, 27, 3, 59, 59)), evening);
  assert.equal(S.today(at(2026, 11, 27, 4, 0, 0)), evening + 1);
  assert.equal(S.today(at(2026, 11, 26, 4, 0, 0)), evening);
  assert.equal(S.today(at(2026, 11, 26, 3, 59)), evening - 1);
});

test("days follow the calendar across a change of clocks and of year", () => {
  // Noon on consecutive days, through the last Sunday of March and of October.
  for (let [year, month, day] of [[2026, 2, 27], [2026, 9, 23], [2026, 11, 29]]) {
    let first = S.today(at(year, month, day, 12));
    for (let offset = 1; offset <= 5; offset++) assert.equal(S.today(at(year, month, day + offset, 12)), first + offset);
  }
});

test("the day changes at four by the clock, also on the two days a year when the clocks change", () => {
  inZone("Europe/Paris", () => {
    // In 2027 the clocks go forward on 28 March and back on 31 October; 15 June is a day like the others.
    for (let [month, day] of [[2, 28], [9, 31], [5, 15]]) {
      let evening = S.today(at(2027, month, day - 1, 23, 0)), label = `${day}/${month + 1}`;
      assert.equal(S.today(at(2027, month, day, 0, 30)), evening, label);
      assert.equal(S.today(at(2027, month, day, 3, 59)), evening, label);
      assert.equal(S.today(at(2027, month, day, 4, 0)), evening + 1, label);
      assert.equal(S.today(at(2027, month, day, 4, 59)), evening + 1, label);
      assert.equal(S.today(at(2027, month, day, 23, 0)), evening + 1, label);
      assert.equal(S.today(at(2027, month, day + 1, 3, 59)), evening + 1, label);
    }
  });
});

test("but for one hour on each of those two days, every moment of a year keeps the day number it always had", () => {
  // The day as it was worked out before: four hours of elapsed time were taken
  // off, which is not four hours by the clock on the days it changes. These
  // numbers are in the files of those who use the plugin, and must not move.
  let formerly = now => {
    let date = new Date(now - 4 * 3600000);
    return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
  };
  let two = value => String(value).padStart(2, "0");
  // The moments of 2027, half an hour apart, whose day number is no longer the same.
  let moved = zone => inZone(zone, () => {
    let found = [], count = 0;
    for (let now = at(2027, 0, 1), end = at(2028, 0, 1); now < end; now += 1800000) {
      count++;
      if (S.today(now) === formerly(now)) continue;
      let date = new Date(now);
      found.push(`${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`);
    }
    assert.equal(count, 365 * 48, zone);
    return found;
  });
  // Clocks forward: the hour after four, which used to belong to the day before.
  // Clocks back: the hour before four, which used to belong to the day after.
  assert.deepEqual(moved("Europe/Paris"), ["03-28 04:00", "03-28 04:30", "10-31 03:00", "10-31 03:30"]);
  assert.deepEqual(moved("America/New_York"), ["03-14 04:00", "03-14 04:30", "11-07 03:00", "11-07 03:30"]);
  // South of the equator the two days come the other way round.
  assert.deepEqual(moved("Australia/Sydney"), ["04-04 03:00", "04-04 03:30", "10-03 04:00", "10-03 04:30"]);
  // Where the clocks never change, nothing does.
  assert.deepEqual(moved("Asia/Tokyo"), []);
  assert.deepEqual(moved("UTC"), []);
});

test("a day number gives back its calendar date", () => {
  let day = S.today(at(2027, 0, 15, 12));
  let date = S.dateOf(day);
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()], [2027, 0, 15, 0]);
  assert.equal(S.today(S.dateOf(day).getTime() + 12 * 3600000), day);
});

test("a card never answered is new; its first answers give one, two and four days", () => {
  assert.equal(S.status(null, 100), "new");
  assert.deepEqual(S.preview(null, 100), { again: 0, hard: 1, good: 2, easy: 4 });
  assert.deepEqual(S.answer(null, "good", 100), { interval: 2, ease: 2.5, due: 102, reps: 1, lapses: 0, first: 100, last: 100 });
  assert.deepEqual(S.answer(null, "hard", 100), { interval: 1, ease: 2.5, due: 101, reps: 1, lapses: 0, first: 100, last: 100 });
  assert.deepEqual(S.answer(null, "easy", 100), { interval: 4, ease: 2.5, due: 104, reps: 1, lapses: 0, first: 100, last: 100 });
});

test("a new card answered again is being learned, due the same day, at no cost to its ease", () => {
  let state = S.answer(null, "again", 100);
  assert.deepEqual(state, { interval: 0, ease: 2.5, due: 100, reps: 0, lapses: 0, first: 100, last: 100 });
  assert.equal(S.status(state, 100), "learning");
  assert.equal(S.isLearning(state), true);
  assert.equal(S.isDue(state, 100), true);
  // Again and again: nothing gets worse.
  assert.deepEqual(S.answer(state, "again", 100), state);
  // Learned the day after: the first day it was seen is kept.
  assert.deepEqual(S.answer(state, "good", 101), { interval: 2, ease: 2.5, due: 103, reps: 1, lapses: 0, first: 100, last: 101 });
});

test("a known card grows by its ease; hard and easy move the ease", () => {
  let known = { interval: 10, ease: 2.5, due: 200, reps: 3, lapses: 0, first: 100, last: 190 };
  assert.deepEqual(S.preview(known, 200), { again: 0, hard: 12, good: 25, easy: 33 });
  assert.deepEqual(S.answer(known, "good", 200), { ...known, interval: 25, due: 225, reps: 4, last: 200 });
  assert.deepEqual(S.answer(known, "hard", 200), { ...known, interval: 12, ease: 2.35, due: 212, reps: 4, last: 200 });
  assert.deepEqual(S.answer(known, "easy", 200), { ...known, interval: 33, ease: 2.65, due: 233, reps: 4, last: 200 });
  assert.equal(S.status(known, 199), "known");
  assert.equal(S.status(known, 200), "due");
  assert.equal(S.status(known, 400), "due");
});

test("the state given is left untouched", () => {
  let known = Object.freeze({ interval: 10, ease: 2.5, due: 200, reps: 3, lapses: 0, first: 100, last: 190 });
  for (let answer of S.ANSWERS) S.answer(known, answer, 200);
  assert.deepEqual(known, { interval: 10, ease: 2.5, due: 200, reps: 3, lapses: 0, first: 100, last: 190 });
});

test("a card forgotten is learned again, with a lower ease and one more lapse", () => {
  let known = { interval: 30, ease: 2.5, due: 200, reps: 5, lapses: 1, first: 100, last: 170 };
  let lapsed = S.answer(known, "again", 203);
  assert.deepEqual(lapsed, { interval: 0, ease: 2.3, due: 203, reps: 0, lapses: 2, first: 100, last: 203 });
  assert.deepEqual(S.preview(lapsed, 203), { again: 0, hard: 1, good: 2, easy: 4 });
  // Learning it again does not touch the ease.
  assert.equal(S.answer(lapsed, "easy", 203).ease, 2.3);
  assert.equal(S.answer(lapsed, "hard", 203).ease, 2.3);
});

test("the ease never goes below 1.3", () => {
  let state = { interval: 5, ease: 1.4, due: 200, reps: 2, lapses: 0, first: 100, last: 195 };
  assert.equal(S.answer(state, "again", 200).ease, 1.3);
  assert.equal(S.answer(state, "hard", 200).ease, 1.3);
  let low = { ...state, ease: 1.3 };
  assert.equal(S.answer(low, "again", 200).ease, 1.3);
  assert.equal(S.answer(low, "hard", 200).ease, 1.3);
  for (let round = 0; round < 30; round++) state = S.answer(S.answer(state, "good", state.due), "again", state.due);
  assert.equal(state.ease, 1.3);
});

test("each right answer gives a longer delay than the one before, even for short intervals and low ease", () => {
  for (let interval of [1, 2, 3, 7, 30, 400]) {
    for (let ease of [1.3, 1.5, 2.5, 3.2]) {
      let delays = S.preview({ interval, ease, due: 500, reps: 1, lapses: 0, first: 1, last: 1 }, 500);
      assert.ok(delays.hard > interval, `hard ${interval} ${ease}`);
      assert.ok(delays.good > delays.hard, `good ${interval} ${ease}`);
      assert.ok(delays.easy > delays.good, `easy ${interval} ${ease}`);
    }
  }
});

test("a card remembered after its date is given credit for the delay", () => {
  let known = { interval: 10, ease: 2.5, due: 200, reps: 3, lapses: 0, first: 100, last: 190 };
  let onTime = S.preview(known, 200), late = S.preview(known, 220);
  assert.deepEqual(late, { again: 0, hard: 18, good: 50, easy: 98 });
  for (let answer of ["hard", "good", "easy"]) assert.ok(late[answer] > onTime[answer], answer);
  // Reviewed before its date: no more than on time.
  assert.deepEqual(S.preview(known, 195), onTime);
});

test("intervals stop at ten years", () => {
  let old = { interval: 3000, ease: 2.5, due: 5000, reps: 9, lapses: 0, first: 1, last: 2000 };
  assert.deepEqual(S.preview(old, 5000), { again: 0, hard: 3600, good: 3650, easy: 3650 });
  assert.equal(S.answer(old, "easy", 5000).due, 5000 + 3650);
});

test("the ease is kept to two decimals", () => {
  let state = { interval: 5, ease: 2.5, due: 200, reps: 2, lapses: 0, first: 100, last: 195 };
  for (let round = 0; round < 7; round++) state = S.answer(state, "hard", state.due);
  assert.equal(state.ease, 1.45);
  assert.equal(String(state.ease).length <= 4, true);
});

test("an answer that does not exist is refused", () => {
  assert.throws(() => S.answer(null, "perfect", 100), /Unknown answer/);
  assert.throws(() => S.answer(null, undefined, 100), /Unknown answer/);
});

test("a state read from a file is kept when sound, mended where it can be, dropped otherwise", () => {
  let sound = { interval: 3, ease: 2.35, due: 120, reps: 2, lapses: 1, first: 100, last: 117 };
  assert.deepEqual(S.normalize(sound), sound);
  assert.deepEqual(S.normalize({ interval: 3, ease: 0.2, due: 120 }), { interval: 3, ease: 1.3, due: 120, reps: 0, lapses: 0, first: 120, last: 120 });
  assert.deepEqual(S.normalize({ ...sound, interval: 99999 }).interval, 3650);
  assert.deepEqual(S.normalize({ ...sound, ease: 2.123456 }).ease, 2.12);
  for (let broken of [null, undefined, 3, "x", [], {}, { interval: -1, ease: 2.5, due: 1 }, { interval: 1.5, ease: 2.5, due: 1 },
    { interval: 1, ease: "2.5", due: 1 }, { interval: 1, ease: NaN, due: 1 }, { interval: 1, ease: 2.5 }, { interval: 1, ease: 2.5, due: "x" }]) {
    assert.equal(S.normalize(broken), null, JSON.stringify(broken));
  }
});

test("a long run of right answers spreads the reviews out", () => {
  let state = null, day = 1000, days = [];
  for (let round = 0; round < 8; round++) {
    state = S.answer(state, "good", day);
    days.push(state.interval);
    day = state.due;
  }
  assert.deepEqual(days, [2, 5, 13, 33, 83, 208, 520, 1300]);
});
