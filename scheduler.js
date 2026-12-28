/* SPDX-License-Identifier: AGPL-3.0-or-later */
/* When a card comes back. Spaced repetition in the manner of SM-2: each card
 * has an interval in days and an ease, the factor its interval grows by.
 * Nothing here knows about Zotero: days are whole numbers, and what a card
 * has been through is a plain object.
 *
 *   { interval, ease, due, reps, lapses, first, last }
 *
 * interval: days until the next review; 0 while the card is being learned.
 * due, first, last: day numbers, as today() gives them. A card never answered
 * has no state at all.
 * reps: right answers in a row since the card was last forgotten.
 * lapses: how many times the card was forgotten once it was known.
 *
 * Used by deck.js to compose and run a session, by state.js to check what
 * is read from the file, and by flashcards.js for dates and for what each
 * button announces. Zotero loads this file as a plain script; the unit tests
 * load it as a module. */
var FlashcardsScheduler = {
  // The four answers, from the worst to the best: the keys 1 to 4 and the
  // buttons follow this order.
  ANSWERS: Object.freeze(["again", "hard", "good", "easy"]),
  // Milliseconds in a day.
  DAY: 86400000,
  // A day begins at four in the morning: a review after midnight still
  // belongs to the evening before.
  ROLLOVER_HOURS: 4,
  // The ease of a card: 2.5 to begin with, never under 1.3. It moves only when
  // a card that was already known is answered: down by 0.2 when it was
  // forgotten, down by 0.15 for "hard", up by 0.15 for "easy". "Good" leaves it
  // as it is.
  EASE: Object.freeze({ start: 2.5, min: 1.3, again: -0.2, hard: -0.15, easy: 0.15 }),
  // Days given by the first right answer, and whenever a card is learned again.
  FIRST: Object.freeze({ hard: 1, good: 2, easy: 4 }),
  // "Hard" multiplies the interval by 1.2, whatever the ease.
  HARD_FACTOR: 1.2,
  // "Easy" multiplies the interval by the ease, and then by 1.3.
  EASY_BONUS: 1.3,
  // How much of a delay counts: a card remembered well after its date had a
  // longer interval than the one it was given. A quarter of the days late are
  // added to the interval before it grows for "hard", half of them for "good",
  // all of them for "easy".
  LATE: Object.freeze({ hard: 0.25, good: 0.5, easy: 1 }),
  // No interval goes beyond ten years.
  MAX_INTERVAL: 3650,

  // The number of the day a moment belongs to, in local time: whole days since
  // 1970, counted on the calendar and not in hours, so that the day of 23 or 25
  // hours when the clocks change counts for one like the others.
  // now: a time in milliseconds. The day is the one of the calendar, or the
  // one before while it is not yet four by the clock: the number changes at
  // four in the morning and not at midnight, on the two days a year when the
  // clocks change as on every other.
  // These numbers are written in the record's file: a moment must keep the
  // number it has, whatever is changed here.
  today(now = Date.now()) {
    let date = new Date(Number(now));
    let day = Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / this.DAY);
    return date.getHours() < this.ROLLOVER_HOURS ? day - 1 : day;
  },

  // The calendar date of a day number, at midnight local time: the reverse of
  // today(), for showing a day to the user.
  dateOf(day) {
    let utc = new Date(day * this.DAY);
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
  },

  // Whether a card has been answered without being known yet: it has a state,
  // and no interval.
  isLearning(state) {
    return !!state && state.interval === 0;
  },

  // Whether a card that has a state is to be seen on that day, or was before.
  isDue(state, today) {
    return !!state && state.due <= today;
  },

  // "new", "learning" (seen, not yet known), "due" or "known" (not due yet).
  // state: null for a card never answered.
  status(state, today) {
    if (!state) return "new";
    if (state.interval === 0) return "learning";
    return state.due <= today ? "due" : "known";
  },

  // The interval, in days, that each right answer would give; each longer
  // than the one before.
  // A card without an interval (new, or being learned again) gets the fixed
  // days of FIRST. Otherwise the interval it had, plus the share of its
  // lateness that LATE grants to the answer, is multiplied by 1.2 for "hard",
  // by the ease for "good", by the ease and the bonus for "easy", and rounded
  // to whole days. "Hard" gives at least one day more than before, "good" at
  // least one more than "hard", "easy" at least one more than "good": that
  // keeps them in order when the interval is short or the ease low. Each stops
  // at MAX_INTERVAL, the one place where two of them may be equal.
  // today: the day of the answer. A card seen before its date is treated as on
  // time.
  intervals(state, today) {
    let before = state ? state.interval : 0;
    if (!before) return { ...this.FIRST };
    let late = Math.max(0, today - state.due);
    // The interval grown for one answer, no less than its floor, no more than
    // the cap.
    let grow = (answer, factor, least) =>
      Math.min(this.MAX_INTERVAL, Math.max(least, Math.round((before + late * this.LATE[answer]) * factor)));
    let hard = grow("hard", this.HARD_FACTOR, before + 1);
    let good = grow("good", state.ease, hard + 1);
    let easy = grow("easy", state.ease * this.EASY_BONUS, good + 1);
    return { hard, good, easy };
  },

  // The delay each answer would give, in days; 0 for a card that comes back
  // in the same session.
  preview(state, today) {
    return { again: 0, ...this.intervals(state, today) };
  },

  // The state of a card after an answer. The state given is left as it was.
  // state: null for a card never answered. answer: one of ANSWERS; anything
  // else throws. today: the day number of the answer, which becomes the last
  // day the card was seen, and the first one for a card never answered.
  answer(state, answer, today) {
    if (!this.ANSWERS.includes(answer)) throw new Error("Unknown answer: " + answer);
    let next = state
      ? { ...state }
      : { interval: 0, ease: this.EASE.start, due: today, reps: 0, lapses: 0, first: today, last: today };
    let before = next.interval;
    if (answer === "again") {
      // Forgotten: learned again from the start, and harder from now on.
      if (before > 0) {
        next.lapses += 1;
        next.ease += this.EASE.again;
      }
      next.interval = 0;
      next.reps = 0;
      next.due = today;
    }
    else {
      next.interval = this.intervals(state, today)[answer];
      // The ease only moves for a card that was already known.
      if (before > 0 && answer !== "good") next.ease += this.EASE[answer];
      // reps counts the right answers in a row since the card was last forgotten.
      next.reps += 1;
      next.due = today + next.interval;
    }
    // Two decimals, so that sums of 0.15 and 0.2 do not drift, and never under
    // the floor.
    next.ease = Math.max(this.EASE.min, Math.round(next.ease * 100) / 100);
    next.last = today;
    return next;
  },

  // A state read from a file: the same with sound values, or null.
  // The interval and the due day must be whole numbers, not negative, and the
  // ease a number: nothing can be scheduled without them, and the state is
  // dropped. The rest is mended: an interval or an ease out of bounds is
  // brought back within them, counters that are missing start at nought, and a
  // first or last day that is missing is taken to be the due day.
  normalize(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    // A whole number that is not negative.
    let whole = value => Number.isInteger(value) && value >= 0;
    let { interval, ease, due, reps, lapses, first, last } = raw;
    if (!whole(interval) || !whole(due) || typeof ease !== "number" || !Number.isFinite(ease)) return null;
    return {
      interval: Math.min(this.MAX_INTERVAL, interval),
      ease: Math.max(this.EASE.min, Math.round(ease * 100) / 100),
      due,
      reps: whole(reps) ? reps : 0,
      lapses: whole(lapses) ? lapses : 0,
      first: whole(first) ? first : due,
      last: whole(last) ? last : due
    };
  }
};

// For the unit tests, which load this file as a module. In Zotero the variable
// above is what the other scripts read.
if (typeof module !== "undefined") module.exports = FlashcardsScheduler;
