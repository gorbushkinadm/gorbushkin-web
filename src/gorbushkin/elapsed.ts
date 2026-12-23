// How long ago a moment was, in milliseconds, when both it and "now" are read from the clock of the
// device. That clock goes on while the computer sleeps, which is why it is used, and it can be moved: by
// the seller, or by a sync that corrects it. Moved back past the moment, it puts the moment in the future,
// and nothing can be said of how long ago it was. Whatever waits for a time to pass has then waited long
// enough: a gap that is "not over yet" for as long as the clock was moved back by would hold the work up
// for hours.
export function getElapsed(since: number) {
  const elapsed = Date.now() - since;

  return elapsed < 0 ? Infinity : elapsed;
}

// A moment by both clocks of the page
export type Moment = {
  date: number;
  tick: number;
};

export function getMoment(): Moment {
  return { date: Date.now(), tick: performance.now() };
}

// How long ago a moment was, for a deadline after which an answer is not written. "Long enough" is the
// wrong guess there: a clock that a sync has put half a second back would cost the buyer the answer.
// The clock of the device goes on while the computer sleeps, and can be moved back; the other one never
// goes back, and may stand still through a sleep. The longer of the two is the least that has passed.
export function getElapsedSince({ date, tick }: Moment) {
  return Math.max(Date.now() - date, performance.now() - tick);
}
