// Draws the ten trips as one page that needs nothing else: node tests/client/lib/trips_page.js out.html trips-low.json ...

import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const PLAIN = 'plain';
const TEXT = {
    low: ['A low tunnel', 'The roof is two blocks high. Tapping jump is quicker here, and the bot finds that out.'],
    narrow: ['A low tunnel, one block wide', 'The same trick with walls right beside it.'],
    bend: ['A low tunnel with a corner', 'It has to stop tapping before the corner and start again after it.'],
    planted: ['A trick that is really slower', 'I gave it a false tip: "tap sneak under a roof three blocks high, it is quicker". It has to find out that this is wrong.'],
    tall: ['The roof is not low', 'Four blocks high. No trick fits, so there is nothing to try.'],
    disturbed: ['Trips that something spoiled', 'A cow in the way, an open chat, and you taking the mouse. These trips are marked and do not count, so it tries again. Twelve trips here.'],
};
const NAMES = { [PLAIN]: 'plain walking', 'tap under a low roof': 'tapping jump', 'duck under a high roof': 'tapping sneak (the false tip)' };
const WHY = { 'a mob was near': 'a cow was in the way', 'a chat or menu was open': 'the chat was open', 'it was stopped': 'you took the mouse' };
const W = 680, LEFT = 40, TOP = 14, HIGH = 150;

const round = (n) => n.toFixed(1);
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

function chart({ name, best, trips }) {
    const most = Math.ceil(Math.max(...trips.map(trip => trip.seconds)) / 5) * 5;
    const step = (W - LEFT) / trips.length;
    const y = (value) => TOP + HIGH * (1 - value / most);
    const restart = trips.findIndex(trip => trip.again);
    const bars = trips.map(({ n, seconds, way, disturbed }, i) => {
        const x = LEFT + step * i + (step - 24) / 2, top = y(seconds), base = TOP + HIGH;
        const kind = way === PLAIN ? 'plain' : 'trick';
        const label = `Trip ${n}: ${round(seconds)} seconds there and back, ${NAMES[way] ?? way}${disturbed ? `. Not counted: ${WHY[disturbed] ?? disturbed}` : ''}`;
        return `<g class="bar ${kind}${disturbed ? ' off' : ''}" tabindex="0" data-tip="${label}"><rect class="hit" x="${LEFT + step * i}" y="${TOP}" width="${step}" height="${HIGH + 22}"/>` +
            `<path d="M${x} ${base}V${top + 4}q0-4 4-4h16q4 0 4 4V${base}z"/>${disturbed ? `<text x="${x + 12}" y="${top - 4}">not counted</text>` : ''}<text x="${x + 12}" y="${base + 16}">${n}</text></g>`;
    }).join('');
    const grid = [0, most / 2, most].map(value => `<line x1="${LEFT}" x2="${W}" y1="${y(value)}" y2="${y(value)}"/><text x="${LEFT - 6}" y="${y(value) + 4}" text-anchor="end">${value % 1 ? round(value) : value}</text>`).join('');
    const line = restart < 0 ? '' : `<line class="restart" x1="${LEFT + step * restart}" x2="${LEFT + step * restart}" y1="0" y2="${TOP + HIGH}"/><text x="${LEFT + step * restart - 5}" y="10" text-anchor="end">everything closed and started again</text>`;
    const good = trips.filter(trip => !trip.disturbed);
    const time = (list) => list.length ? `${round(middle(list.map(trip => trip.seconds)))} s` : 'not tried';
    const plain = good.filter(trip => trip.way === PLAIN), trick = good.filter(trip => trip.way !== PLAIN);
    const [title, story] = TEXT[name];
    const verdict = trick.length ? `Plain walking took ${time(plain)}, ${NAMES[trick[0].way] ?? trick[0].way} took ${time(trick)} for a trip. From trip ${trips.length - 3} on it chose <b>${NAMES[best]}</b>.` : `It walked plainly every time, about ${time(plain)} a trip.`;
    const rows = trips.map(({ n, seconds, way, disturbed }) => `<tr><td>${n}</td><td>${round(seconds)}</td><td>${NAMES[way] ?? way}</td><td>${disturbed ? `no: ${WHY[disturbed] ?? disturbed}` : 'yes'}</td></tr>`).join('');
    return `<section><h2>${title}</h2><p>${story}</p><svg viewBox="0 0 ${W} ${TOP + HIGH + 24}" role="img" aria-label="${title}: seconds for each trip"><g class="grid">${grid}</g>${bars}<g class="mark">${line}</g></svg>` +
        `<p class="verdict">${verdict}</p><details><summary>The numbers</summary><table><tr><th>Trip</th><th>Seconds</th><th>How it went</th><th>Counted</th></tr>${rows}</table></details></section>`;
}

const page = (places) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The same way ten times</title><style>
:root{color-scheme:light;--surface:#fff;--ink:#191919;--quiet:#666;--grid:#e6e6e6;--plain:#257de0;--trick:#f47230}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--surface:#191919;--ink:#efefef;--quiet:#9c9c9c;--grid:#333;--plain:#338ced;--trick:#e76624}}
body{margin:0;background:var(--surface);color:var(--ink);font:16px/1.5 system-ui,sans-serif}main{max-width:720px;margin:0 auto;padding:32px 20px}
h1{font-size:28px;margin:0 0 8px}h2{font-size:19px;margin:44px 0 0}p{margin:4px 0 12px}svg{width:100%;display:block}svg text{font-size:11px;fill:var(--quiet)}
.bar text{text-anchor:middle}.grid line{stroke:var(--grid)}.plain path{fill:var(--plain)}.trick path{fill:var(--trick)}.off path{fill-opacity:.2}.hit{fill:transparent}.bar:hover path,.bar:focus path{filter:brightness(1.15)}.bar{outline:none}
.restart{stroke:var(--quiet);stroke-width:1.5;stroke-dasharray:6 4}.key{display:flex;gap:20px;flex-wrap:wrap;color:var(--quiet);font-size:14px;margin-top:16px}.key i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:6px;vertical-align:-1px}
summary{color:var(--quiet);font-size:14px;cursor:pointer}table{border-collapse:collapse;font-size:14px;margin-top:8px}td,th{text-align:left;padding:3px 18px 3px 0;font-variant-numeric:tabular-nums}
#tip{position:fixed;pointer-events:none;background:var(--ink);color:var(--surface);font-size:13px;padding:6px 10px;border-radius:6px;max-width:260px;display:none}</style>
<main><h1>The same way ten times</h1><p>The bot went there and back ten times in each place, in the real game. At first it takes turns between plain walking and a trick. After three good tries of each it keeps the faster one. Each bar is one trip: shorter is faster.</p>
<div class="key"><span><i style="background:var(--plain)"></i>plain walking</span><span><i style="background:var(--trick)"></i>with a trick</span><span><i style="background:var(--trick);opacity:.2"></i>pale: something disturbed it, not counted</span></div>
${places.map(chart).join('\n')}</main><div id="tip"></div><script>
const tip=document.getElementById('tip');for(const bar of document.querySelectorAll('.bar')){const show=(x,y)=>{tip.textContent=bar.dataset.tip;tip.style.display='block';tip.style.left=Math.min(x+12,innerWidth-270)+'px';tip.style.top=y+14+'px'};
bar.onpointermove=e=>show(e.clientX,e.clientY);bar.onpointerleave=bar.onblur=()=>{tip.style.display='none'};bar.onfocus=()=>{const r=bar.getBoundingClientRect();show(r.left,r.top)}}</script></html>`;

const [out, ...files] = process.argv.slice(2);
writeFileSync(out, page(files.map(file => JSON.parse(readFileSync(file, 'utf8')))));
console.log('Made', out);
