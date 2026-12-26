// Whether a text may be shown to everyone. When in doubt it may not: the owner sees on their own page what is held back and why,
// and can say the same in other words.

const FILE = /\b[\w-]+\.(?:[cm]?js|jsonl?|java|class|ps1|md|mp4|ts|tsv|csv|py|sh|bat|cmd|exe|dll|jar|log|txt|ya?ml|gradle|gz|zip|jpe?g|png|html?|css|env|key|pem|toml|ini|cfg|lock|docx?|xlsx?|pptx?|od[tsp]|pdf|rtf|epub|zipx?|7z|rar|mov|mkv|webm|avi|mp3|wav|kdbx?|db|sqlite)\b/i;

// in the order they are tried: the first that fits is the reason the owner reads
const NEVER = [
    ['a mail address', /[^\s@]+@[^\s@]+\.\w+|\b[\w.]+\s*(?:\(at\)|\[at\])\s*\w|\b\w+\s+at\s+\w+\s*(?:\(dot\)|\[dot\]|\bdot\b)\s*\w/i],
    ['an account number', /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/],
    ['a place', /-?\b\d{1,3}\.\d{4,}\s*[,;/ ]\s*-?\d{1,3}\.\d{4,}/],
    ['an address', /\b\d+[a-z]?\s+(?:\w+\s+){1,2}(?:street|road|avenue|boulevard|drive|lane)\b|\b\w+(?:stra(?:ß|ss)e|gasse|platz|allee|weg)\s+\d+/i],
    ['a date', /\b\d{1,2}[./]\d{1,2}[./](?:19|20)\d\d\b/],
    ['a key or password', /\b(?:sk|pk|rk|gh[opsu]|github_pat|xox[abeprs]|glpat|hf|AKIA|ASIA|AIza|eyJ|ya29)[-_.A-Za-z0-9]{8,}/],
    ['a key or password', /-----BEGIN|\bbearer\s+\S{8,}|(?<!\/)\bpass(?:word|wd|wort|phrase|code)s?\b|\bkennwort\b|\b(?:secret|token|api[ _-]?key|pin)\b\s*(?:is\b|=|:)|\blog ?in as\b/i],
    ['an IP address', /\b\d{1,3}(?:\.\d{1,3}){3}\b/],
    ['an IP address', /(?:\b[0-9a-f]{1,4}:){3,}[0-9a-f:]*|\b[0-9a-f]{1,4}::[0-9a-f]*|::[0-9a-f]{1,4}\b/i],
    ['a telephone or card number', /(?<![\w.])(?!\d{4}-\d\d-\d\d\b)[+(]*\d(?:[ ()./-]{0,3}\d){7,}(?![\w])/],
    ['a web address', /\b\w+:\/\/|\bwww\.|\b[\w-]+\.(?:com|net|org|io|ai|dev|app|gg|me|co|uk|de|eu|local|lan|internal|ts\.net)\b/i],
    ['a file path', /\b[a-z]:[\\/]|\\[\w.\\-]|~\w*\/|\.\.?\/|file:|(?:^|\s)\/\/\w/i],
    ['a file path', /(?:^|[^\w/])\/(?:home|users?|etc|usr|tmp|var|mnt|root|opt|proc|c|d)(?:\/|\b)|(?:^|[^\w/])\/[\w.-]+\/[\w.-]+/i],
    ['a file path', /\b[\w.-]*[a-z]{3}[\w.-]*\/[\w.-]+\/[\w.-]+/i],
    ['a file name', FILE],
    ['a web address', /\b[\w-]{2,}\.(?!\d)[a-z]{2,}\b/i], // or a file with an ending nobody thought of
    ['a setting of the computer', /%[A-Z_]{3,}%|\$env:|\$\{?[A-Z_]{3,}|\b[A-Z]+(?:_[A-Z]+)+\b/],
    ['the name of a branch', /\b[\w.]+(?:-[\w.]+)*\/[\w.]+(?:-[\w.]+)+|\borigin\//],
    ['an id', /\b(?:msg|task|ctx|run|term|item|orca\w*|toolu|req|sess(?:ion)?|dispatch|agent)_\w{4,}|\b(?:dispatch|bot|orca\w*|term|task):[\w+-]{3,}/i],
    ['an id', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i],
    ['a commit', /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b|\bcommit\s+[0-9a-f]{5,}/i],
    ['a port', /\blocalhost\b|\bports?\s*:?\s*\d{2,5}\b|(?:^|\s|[a-z]):\d{4,5}\b/i],
    ['a process number', /\b(?:pid|process(?:\s*(?:id|number|no\.?))?)\s*[:#=]?\s*\d{2,}/i],
    ['a command', /\b(?:npm|npx|pnpm|ssh|scp|curl|wget|gradlew?|powershell|pwsh|rtk)\s+[\w./-]|\bgit\s+(?:push|pull|fetch|merge|commit|checkout|reset|log|clone|rebase|status|switch|worktree)\b|\bnode\s+[-\w./]*[./]|(?:^|\s)--[a-z][\w-]+/i],
    ['a key or password', /(?=[\w+=-]*\d)(?=[\w+=-]*[a-z])[\w+=-]{20,}/i],
];

/** A text without what is not seen, which could hide a word from the search. */
export const plain = (text) => String(text).normalize('NFKC').replaceAll(/\p{Cf}/gu, '').replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]/gu, sign => sign === '\n' || sign === '\t' ? sign : ' ');

const literal = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The parts of a name: at dashes, spaces and underscores, and where small letters turn to capitals. */
const partsOf = (name) => plain(name).trim().split(/[-_\s]+|(?<=\p{Ll})(?=\p{Lu})/u).filter(part => part);
/** A name however it is written: with dashes, spaces, underscores or nothing anywhere in it. */
const anyWriting = (name) => [...partsOf(name).join('')].map(literal).join('[-_\\s]*');
const search = (all) => all.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(all)].join('|')})`, 'iu') : null;
const whole = (name) => `${anyWriting(name)}(?![\\p{L}\\p{N}])`;

/**
 * Names that may not be shown, as two searches: never holds a text back, seen only marks it for the owner before they say yes.
 * @param {string[]} people - and computers. Found also at the beginning of a longer word.
 * @param {string[]} places - workspaces and projects, found as whole words.
 * @param {string[]} own - those of this project. "tunnel-run" is held back, but "a tunnel run" is what the bot does.
 * @param {Set<string>} ordinary - small words that are no secret. A name that is one of them, such as "mining", is only marked.
 */
export function namesIn({ people = [], places = [], own = [], ordinary = new Set() } = {}) {
    const good = (name) => typeof name === 'string' && name.trim().length > 2;
    const isPlain = (name) => ordinary.has(name.trim().toLowerCase());
    const written = (name) => `${partsOf(name).map(literal).join('[-_]?')}(?![\\p{L}\\p{N}])`;
    const [others, ours] = [places.filter(name => good(name) && !own.includes(name)), own.filter(good)];
    return {
        never: search([...people.filter(good).map(anyWriting), ...others.filter(name => !isPlain(name)).map(whole), ...ours.filter(name => partsOf(name).length > 1).map(written)]),
        seen: search([...others.filter(isPlain), ...ours].map(whole)),
    };
}

/** Names in a text that are ordinary words too, for the owner to look at. */
export const namesSeen = (text, names) => {
    const all = names?.seen ? [...plain(text).matchAll(new RegExp(names.seen.source, 'giu'))].map(([found]) => found.toLowerCase()) : [];
    return [...new Set(all)];
};

/** Why a text may not be shown: {why, found}, or null when it may. names is what namesIn gives. */
export function secretIn(text, names = null) {
    const all = plain(text);
    // nobody writes one, and the searches below take seconds for it
    if (/\S{400}/.test(all)) return { why: 'a very long word', found: `${all.match(/\S{400}/)[0].slice(0, 30)}...` };
    const name = names?.never && all.match(names.never);
    if (name) return { why: 'a name', found: name[0] };
    // text can also come in the form it has in an address
    for (const form of new Set([all, all.replaceAll(/%[0-9a-f]{2}/gi, code => String.fromCharCode(parseInt(code.slice(1), 16)))])) {
        for (const [why, sign] of NEVER) {
            const found = form.match(sign);
            if (found) return { why, found: found[0].trim().slice(0, 60) };
        }
    }
    return null;
}
