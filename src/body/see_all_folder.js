/** The folder in a bot's own that has everything see-all writes down. Saved sessions leave it out (sessions.js). */
export const SEE_ALL_FOLDER = 'see_all';

/** The file in a bot's folder with what outside agents were told in see-all (told_places.js). */
export const TOLD_FILE = 'not_in_sight.json';

/**
 * That file after a load, from the text it had and the one of the session, if the session has one. Hashes can be put together
 * only when they were made with the same salt, the first line. The session's are kept when it is another.
 */
export function joinTold(before, saved) {
    if (!saved) return before;
    const [now, then] = [before, saved].map(text => text.split('\n').filter(line => line));
    return now[0] === then[0] ? [...new Set([...then, ...now])].join('\n') + '\n' : saved;
}
