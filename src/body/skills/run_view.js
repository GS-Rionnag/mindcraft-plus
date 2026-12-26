const UPHILL = -15; // degrees. What is over the head further on has to be seen too
const DEEP = 10; // degrees more, which still show the way ahead

/**
 * How far down the view may be while it walks or runs, as [least, most] in degrees below the horizon. People look where they are
 * going, and the floor from about two blocks on is on the screen all the same. A view in between is kept, so that the head does
 * not nod. Every skill that walks takes it from here.
 * @param {Object} hands - the person of human_limits.json.
 * @param {boolean} uphill - whether a step up comes soon.
 * @param {boolean} low - whether the way goes down, or through places not seen before: what is right behind an edge or round a bend
 *   shows only to a lower view.
 * @param {boolean} deep - whether a look at the ground just took it lower than that. It stays there for a while, and then comes up in one move.
 */
export function runView(hands, uphill, low, deep = true) {
    const slope = [hands.run_view_slope, hands.run_view_slope + (deep ? DEEP : 2)];
    if (uphill) return [UPHILL, low ? slope[1] : hands.run_view_down];
    return low ? slope : [hands.run_view_up, hands.run_view_down];
}
