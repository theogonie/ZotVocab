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
 * has no state at all. */
var FlashcardsScheduler = {
  ANSWERS: Object.freeze(["again", "hard", "good", "easy"]),
  DAY: 86400000,
  // A day begins at four in the morning: a review after midnight still
  // belongs to the evening before.
  ROLLOVER_HOURS: 4,
  EASE: Object.freeze({ start: 2.5, min: 1.3, again: -0.2, hard: -0.15, easy: 0.15 }),
  // Days given by the first right answer, and whenever a card is learned again.
  FIRST: Object.freeze({ hard: 1, good: 2, easy: 4 }),
  HARD_FACTOR: 1.2,
  EASY_BONUS: 1.3,
  // How much of a delay counts: a card remembered well after its date had a
  // longer interval than the one it was given.
  LATE: Object.freeze({ hard: 0.25, good: 0.5, easy: 1 }),
  MAX_INTERVAL: 3650,

  // The number of the day a moment belongs to, in local time.
  today(now = Date.now()) {
    let date = new Date(Number(now) - this.ROLLOVER_HOURS * 3600000);
    return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / this.DAY);
  },

  // The calendar date of a day number, at midnight local time.
  dateOf(day) {
    let utc = new Date(day * this.DAY);
    return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
  },

  isLearning(state) {
    return !!state && state.interval === 0;
  },

  isDue(state, today) {
    return !!state && state.due <= today;
  },

  // "new", "learning" (seen, not yet known), "due" or "known" (not due yet).
  status(state, today) {
    if (!state) return "new";
    if (state.interval === 0) return "learning";
    return state.due <= today ? "due" : "known";
  },

  // The interval, in days, that each right answer would give; each longer
  // than the one before.
  intervals(state, today) {
    let before = state ? state.interval : 0;
    if (!before) return { ...this.FIRST };
    let late = Math.max(0, today - state.due);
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
      next.reps += 1;
      next.due = today + next.interval;
    }
    next.ease = Math.max(this.EASE.min, Math.round(next.ease * 100) / 100);
    next.last = today;
    return next;
  },

  // A state read from a file: the same with sound values, or null.
  normalize(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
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

if (typeof module !== "undefined") module.exports = FlashcardsScheduler;
