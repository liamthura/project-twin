// Contrast ratios for every foreground/ground pair the APP uses, in both modes.
// Covers semantic surfaces, 8aab5cc whisper button fills (including Primary
// Cobalt gradient stops and soft warm-stone secondary surfaces), micro-rect
// tags, recessed segmented tracks, switches, control boundaries, and the
// non-inverting ground-inverse surface.
//
// Run: node design/app-contrast.mjs
// Exits non-zero if any UNEXPECTED pair falls below its threshold, so it can
// gate CI.
const T = {
  Light: {
    paper: [250,250,249], card: [255,255,255], muted: [245,245,244], ink: [28,25,23],
    'muted-fg': [112,106,102], border: [231,229,228],
    indigo: [61,93,219], 'indigo-tint': [235,240,255], link: [61,93,219], 'on-primary': [255,255,255],
    // 8aab5cc Primary Cobalt gradient stops & Secondary soft warm-stone tonal fills
    'btn-primary-top': [71,103,226], 'btn-primary-mid': [62,94,218], 'btn-primary-bot': [54,85,210],
    'btn-sec-top': [245,244,240], 'btn-sec-bot': [236,234,228],
    'btn-danger-solid-top': [213,52,52], 'btn-danger-solid-bot': [186,34,34],
    'on-destructive': [250,250,250],
    // 8aab5cc Recessed segmented track
    'seg-track': [236,234,229], 'seg-inactive-fg': [88,82,78],
    clay: [228,123,78], 'clay-tint': [251,235,228], 'clay-ink': [142,55,20],
    verdigris: [57,117,127], 'verdigris-tint': [233,241,242], 'verdigris-ink': [31,81,89],
    success: [26,153,72], warning: [200,144,4], destructive: [202,43,43],
    'indigo-ink': [45,72,184], 'success-ink': [20,110,53],
    'destructive-ink': [166,29,29], 'warning-ink': [138,83,5],
    'success-tint': [234,247,238], 'destructive-tint': [254,242,242], 'warning-tint': [254,247,230],
    'input-border': [152,143,139],
    // MYGIST-36 finalized --field-* tokens (Light)
    'field-bg': [252,251,250],
    'field-bg-focus': [255,255,255],
    'field-border': [221,218,213],
    'field-border-hover': [194,189,183],
    'field-border-focus': [61,93,219],
    'field-border-error': [202,43,43],
    'field-text': [28,25,23],
    'field-placeholder': [112,106,102],
    'switch-off': [220,218,217],
    'switch-off-on-muted': [212,210,209],
    'ground-inverse': [28,25,23],
    'ground-inverse-card': [36,33,31],
    'on-inverse': [245,245,244],
    'on-inverse-muted': [193,191,190],
    'btn-inverse-bg': [48,45,43],
    'input-border-inverse': [126,123,121],
    'pill-inverse': [75,75,75],
    'pill-placeholder': [194,194,192],
  },
  Dark: {
    paper: [18,18,17], card: [26,26,25], muted: [36,36,35], ink: [245,245,244],
    'muted-fg': [168,162,159], border: [42,42,40],
    indigo: [67,103,249], 'indigo-tint': [34,40,58], link: [97,127,250], 'on-primary': [255,255,255],
    // 8aab5cc Primary Cobalt gradient stops (mid #4568F2 / bot #3B5EE8) & Secondary warm matte fills
    'btn-primary-top': [80,115,252], 'btn-primary-mid': [69,104,242], 'btn-primary-bot': [59,94,232],
    'btn-sec-top': [37,36,34], 'btn-sec-bot': [30,29,27],
    'btn-danger-solid-top': [223,60,60], 'btn-danger-solid-bot': [191,36,36],
    'on-destructive': [250,250,250],
    // 8aab5cc Recessed segmented track
    'seg-track': [20,20,19], 'seg-inactive-fg': [168,162,159],
    clay: [222,133,94], 'clay-tint': [43,30,24], 'clay-ink': [242,173,140],
    verdigris: [77,165,178], 'verdigris-tint': [24,39,41], 'verdigris-ink': [130,202,213],
    success: [51,204,107], warning: [244,185,37], destructive: [225,51,51],
    'indigo-ink': [139,163,253], 'success-ink': [114,224,155],
    'destructive-ink': [252,165,165], 'warning-ink': [252,211,77],
    'success-tint': [21,43,30], 'destructive-tint': [51,25,26], 'warning-tint': [45,35,18],
    'input-border': [104,104,100],
    // MYGIST-36 finalized --field-* tokens (Dark)
    'field-bg': [21,21,20],
    'field-bg-focus': [22,22,21],
    'field-border': [46,45,42],
    'field-border-hover': [71,69,64],
    'field-border-focus': [88,120,250],
    'field-border-error': [232,84,84],
    'field-text': [245,245,244],
    'field-placeholder': [154,148,144],
    'switch-off': [62,60,59],
    'switch-off-on-muted': [69,68,66],
    'ground-inverse': [39,35,33],
    'ground-inverse-card': [46,41,38],
    'on-inverse': [245,245,244],
    'on-inverse-muted': [196,193,191],
    'btn-inverse-bg': [57,53,51],
    'input-border-inverse': [132,129,127],
    'pill-inverse': [75,75,75],
    'pill-placeholder': [194,194,192],
  },
};

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const L = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [hi, lo] = [L(a), L(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const PAIRS = [
  ['ink / paper',            'ink', 'paper', 4.5, 'text', 'body and headings'],
  ['ink / card',             'ink', 'card', 4.5, 'text', 'text in cards'],
  ['muted-fg / paper',       'muted-fg', 'paper', 4.5, 'text', 'sub copy'],
  ['muted-fg / card',        'muted-fg', 'card', 4.5, 'text', 'helper text, counts'],
  ['muted-fg / muted',       'muted-fg', 'muted', 4.5, 'text', 'muted surface labels'],
  ['seg-inactive-fg / seg-track', 'seg-inactive-fg', 'seg-track', 4.5, 'text', 'recessed segmented control inactive label'],
  ['link / paper',           'link', 'paper', 4.5, 'text', 'Ghost buttons, text links'],
  ['link / card',            'link', 'card', 4.5, 'text', 'Tabs active, RailSubItem current'],
  ['indigo-ink / indigo-tint','indigo-ink', 'indigo-tint', 4.5, 'text', 'Badge Cobalt / accent chip'],
  ['on-primary / indigo',    'on-primary', 'indigo', 4.5, 'text', 'Primary button base token'],
  ['on-primary / btn-primary-mid', 'on-primary', 'btn-primary-mid', 4.5, 'text', 'Primary Cobalt button gradient mid (label centre)'],
  ['on-primary / btn-primary-bot', 'on-primary', 'btn-primary-bot', 4.5, 'text', 'Primary Cobalt button gradient bottom stop'],
  ['on-primary / btn-primary-top', 'on-primary', 'btn-primary-top', null, 'fill', 'Primary Cobalt gradient top bevel stop (above text baseline)'],
  ['ink / btn-sec-top',      'ink', 'btn-sec-top', 4.5, 'text', 'Secondary warm-stone button top stop'],
  ['ink / btn-sec-bot',      'ink', 'btn-sec-bot', 4.5, 'text', 'Secondary warm-stone button bottom stop'],
  ['on-destructive / btn-danger-solid-bot', 'on-destructive', 'btn-danger-solid-bot', 4.5, 'text', 'Hold-to-confirm / destructive solid button'],
  ['ink / muted',            'ink', 'muted', 4.5, 'text', 'Badge Neutral'],
  ['success-ink / success-tint','success-ink','success-tint', 4.5, 'text', 'Badge Positive'],
  ['destructive-ink / destructive-tint','destructive-ink','destructive-tint', 4.5, 'text', 'Badge Critical / secret quarantine'],
  ['warning-ink / warning-tint','warning-ink','warning-tint', 4.5, 'text', 'Badge Warning / standing instruction'],
  ['verdigris-ink / verdigris-tint','verdigris-ink','verdigris-tint', 4.5, 'text', 'Badge Verdigris / live trust'],
  ['clay-ink / clay-tint',   'clay-ink', 'clay-tint', 4.5, 'text', 'Badge Clay / AI provenance & Quarantine band'],
  ['muted-fg / clay-tint',   'muted-fg', 'clay-tint', 4.5, 'text', 'delegate offer sub copy'],
  ['ink / clay-tint',        'ink', 'clay-tint', 4.5, 'text', 'delegate offer heading'],

  // Control boundaries (WCAG 1.4.11 >=3:1)
  ['input border / card',    'input-border', 'card', 3.0, 'boundary', 'Checkbox / Switch boundary (legacy --input untouched)'],
  ['input border / paper',   'input-border', 'paper', 3.0, 'boundary', 'control edges on page ground'],

  // MYGIST-36 Text-field tokens (--field-*): text/placeholder >=4.5, focus/error >=3.0.
  // Resting/hover --field-border are intentionally subtle (tracked as -- per Liam's sign-off).
  ['field-text / field-bg',              'field-text', 'field-bg', 4.5, 'text', 'entered text on resting field surface'],
  ['field-text / field-bg-focus',        'field-text', 'field-bg-focus', 4.5, 'text', 'entered text on focused field surface'],
  ['field-placeholder / field-bg',       'field-placeholder', 'field-bg', 4.5, 'text', 'placeholder on resting field surface'],
  ['field-placeholder / field-bg-focus', 'field-placeholder', 'field-bg-focus', 4.5, 'text', 'placeholder on focused field surface'],
  ['field-border-focus / card',          'field-border-focus', 'card', 3.0, 'boundary', 'focused text-field boundary on card'],
  ['field-border-focus / field-bg-focus','field-border-focus', 'field-bg-focus', 3.0, 'boundary', 'focused text-field boundary on its fill'],
  ['field-border-error / card',          'field-border-error', 'card', 3.0, 'boundary', 'invalid text-field boundary on card'],
  ['field-border-error / field-bg-focus','field-border-error', 'field-bg-focus', 3.0, 'boundary', 'invalid text-field boundary on focused fill'],
  ['field-border / card (resting)',      'field-border', 'card', null, 'boundary', 'resting text-field hairline — subtle by design, Liam sign-off'],
  ['field-border-hover / card',          'field-border-hover', 'card', null, 'boundary', 'hover text-field hairline — gentle step-up'],

  // Switch state & thumb pairs
  ['switch off / switch on', 'switch-off', 'link', 3.0, 'state', 'Switch off vs on track'],
  ['switch thumb / on track', 'on-primary', 'link', 3.0, 'boundary', 'white thumb on the on track'],
  ['switch off / card',      'switch-off', 'card', null, 'fill', 'off track on a card -- watched, not required'],
  ['switch off / muted',     'switch-off-on-muted', 'muted', null, 'fill', 'off track on a muted card'],
  ['switch thumb / off track','on-primary', 'switch-off', null, 'fill', 'white thumb; reads by shadow and ring'],

  // Non-inverting ground-inverse & editorial band surfaces (Landing + Overview)
  ['ink / verdigris-tint',       'ink', 'verdigris-tint', 4.5, 'text', 'FAQ heading on Verdigris editorial band'],
  ['muted-fg / verdigris-tint',  'muted-fg', 'verdigris-tint', 4.5, 'text', 'FAQ sub copy & answers on Verdigris band'],
  ['on-inverse / ground-inverse','on-inverse','ground-inverse', 4.5, 'text', 'ground-inverse Provenance & landing dark break'],
  ['on-inverse / ground-inverse-card','on-inverse','ground-inverse-card', 4.5, 'text', 'QuickConnect & closing input on ground-inverse'],
  ['on-inverse-muted / ground-inverse','on-inverse-muted','ground-inverse', 4.5, 'text', 'muted text on ground-inverse'],
  ['on-inverse-muted / ground-inverse-card','on-inverse-muted','ground-inverse-card', 4.5, 'text', 'closing waitlist placeholder & code meta'],
  ['on-inverse / btn-inverse-bg','on-inverse','btn-inverse-bg', 4.5, 'text', 'inverse secondary button (Copy, Theme toggle)'],
  ['input-border-inverse / ground-inverse','input-border-inverse','ground-inverse', 3.0, 'boundary', 'closing waitlist input boundary on ground-inverse'],
  ['pill placeholder / pill','pill-placeholder','pill-inverse', 4.5, 'text', 'closing CTA field -- legacy alias'],
];

const KNOWN_FAILURES = new Map([]);

let failed = 0;
const known = [];
const missing = [];
const rows = PAIRS.map(([name, fg, bg, need, role, ctx]) => {
  for (const [mode, tok] of [['Light', fg], ['Light', bg], ['Dark', fg], ['Dark', bg]]) {
    if (!T[mode][tok]) missing.push(`${name}: no '${tok}' in ${mode}`);
  }
  if (!T.Light[fg] || !T.Light[bg] || !T.Dark[fg] || !T.Dark[bg]) {
    return `| ${name} | ${ctx} | ${role} | ? | ? | ? |`;
  }
  const l = ratio(T.Light[fg], T.Light[bg]);
  const d = ratio(T.Dark[fg], T.Dark[bg]);
  const belowThreshold = need !== null && (l < need || d < need);
  const isKnown = belowThreshold && KNOWN_FAILURES.has(name);
  if (belowThreshold && !isKnown) failed++;
  if (isKnown) known.push(name);
  const f = (v) =>
    `${v.toFixed(2)}${need !== null && v < need ? (isKnown ? ' KNOWN' : ' FAIL') : ''}`;
  return `| ${name} | ${ctx} | ${role} | ${need === null ? '--' : need} | ${f(l)} | ${f(d)} |`;
});
console.log('| Pair | Context | Role | Need | Light | Dark |');
console.log('|---|---|---|---|---|---|');
console.log(rows.join('\n'));
if (known.length) {
  console.log('\nKnown, accepted-and-tracked failures (not passing -- see reasons below):');
  for (const name of known) console.log(`- ${name}: ${KNOWN_FAILURES.get(name)}`);
}
if (missing.length) {
  console.error('\nUnknown token(s) referenced by a pair:');
  for (const m of missing) console.error(`- ${m}`);
  process.exit(1);
}
if (failed) { console.error(`\n${failed} unexpected pair(s) below threshold.`); process.exit(1); }
console.log('\nRows with need `--` are reported, not enforced: no success');
console.log('criterion governs them, and inventing one would be dishonest.');
console.log(known.length
  ? '\nAll pairs pass (or are known, accepted, and tracked -- see above).'
  : '\nAll pairs pass.');
