const UPHILL = -15; // degrees. What is over the head further on has to be seen too
const STEEP = 35; // degrees down that still show the way ahead

/**
 * How far down the view may be while it walks or runs, as [least, most] in degrees below the horizon. People look where they are
 * going, and the floor from about two blocks on is on the screen all the same. A view in between is kept, so that the head does
 * not nod. Every skill that walks takes it from here.
 * @param {Object} hands - the person of human_limits.json.
 * @param {boolean} uphill - whether a step up comes soon.
 * @param {boolean} down - whether there is a reason to look down at the steps.
 */
export function runView(hands, uphill, down) {
    if (uphill) return [UPHILL, hands.run_view_down];
    return [hands.run_view_up, down ? STEEP : hands.run_view_down];
}
