// Whether a text may be shown to everyone. When in doubt it may not: the owner sees on their own page what is held back and why,
// and can say the same in other words.

const FILE = /\b[\w-]+\.(?:[cm]?js|jsonl?|java|class|ps1|md|mp4|ts|tsv|csv|py|sh|bat|cmd|exe|dll|jar|log|txt|ya?ml|gradle|gz|zip|jpe?g|png|html?|css|env|key|pem|toml|ini|cfg|lock)\b/i;

// in the order they are tried: the first that fits is the reason the owner reads
const NEVER = [
    ['a mail address', /[^\s@]+@[^\s@]+\.\w+/],
    ['a key or password', /\b(?:sk|pk|rk|gh[opsu]|github_pat|xox[abeprs]|glpat|hf|AKIA|ASIA|AIza|eyJ|ya29)[-_.A-Za-z0-9]{8,}/],
    ['a key or password', /-----BEGIN|\bbearer\s+\S{8,}|\b(?:pass(?:word|wd|wort|phrase)|secret|token|api[ _-]?key|kennwort)\b\s*(?:is\b|=|:)/i],
    ['an IP address', /\b\d{1,3}(?:\.\d{1,3}){3}\b/],
    ['an IP address', /(?:\b[0-9a-f]{1,4}:){3,}[0-9a-f:]*|\b[0-9a-f]{1,4}::[0-9a-f]*|::[0-9a-f]{1,4}\b/i],
    ['a web address', /\b\w+:\/\/|\bwww\.|\b[\w-]+\.(?:com|net|org|io|ai|dev|app|gg|me|co|uk|de|eu|local|lan|internal|ts\.net)\b/i],
    ['a file path', /\b[a-z]:[\\/]|\\[\w.\\-]|~\/|\.\.?\/|file:/i],
    ['a file path', /(?:^|[^\w/])\/(?:home|users?|etc|usr|tmp|var|mnt|root|opt|proc|c|d)(?:\/|\b)|(?:^|[^\w/])\/[\w.-]+\/[\w.-]+/i],
    ['a file path', /\b[\w.-]*[a-z]{3}[\w.-]*\/[\w.-]+\/[\w.-]+/i],
    ['a file name', FILE],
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

/**
 * Names that may not be shown, as one search.
 * @param {{people: string[], places: string[]}} names - people: found also at the beginning of a longer word. places: workspaces and
 *   computers, found as whole words, with "-", "_" or nothing where the name has a dash. A plain word such as "mining" names nothing.
 */
export function namesIn({ people = [], places = [] } = {}) {
    const good = (name) => typeof name === 'string' && name.trim().length > 2;
    const all = [...people.filter(good).map(name => literal(name.trim())),
        ...places.filter(name => good(name) && /[-_\d]/.test(name)).map(name => `${name.trim().split(/[-_]+/).map(literal).join('[-_]?')}(?![\\p{L}\\p{N}])`)];
    return all.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.join('|')})`, 'iu') : null;
}

/** Why a text may not be shown: {why, found}, or null when it may. names is what namesIn gives. */
export function secretIn(text, names = null) {
    const all = plain(text);
    const name = names && all.match(names);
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
