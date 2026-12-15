import * as fs from 'node:fs';

// Fastest nested JSON flattener to dotted CSV.
//
// The input is one JSON array of row objects (at most 4 MiB, nested at
// most 32 deep). Nested plain objects flatten into dotted column
// names; every other value is one cell. Columns are all leaf names
// any row has, in JavaScript's default string sort order, and the
// table is written as LF-terminated CSV with quotes only where a
// field holds a comma, a double quote, CR or LF.
//
// Where the time goes, and what this does about it:
//
// 1. Parsing. JSON.parse is native and decodes the \uXXXX escapes the
//    inputs are full of far faster than a hand-written scanner, so
//    the whole file is parsed in one call.
//
// 2. Flattening. Rebuilding "a.b.c" name strings and hashing them for
//    every leaf of every row is the naive cost. Instead each distinct
//    key path gets one node in a trie keyed by the short field names
//    (which V8 interns while parsing). A node remembers its full
//    dotted name and, once a leaf lands on it, its column index, so
//    repeat rows pay one short-key Map lookup per field and never
//    rebuild a name. A literal key that already contains dots
//    ({"a.b": 1}) must share a column with the nested path a.b, so
//    the first leaf on a node also checks a name-to-column map;
//    that check runs once per distinct path, not once per leaf.
//
// 3. Cells. Leaves are stored as two flat parallel arrays (column
//    index, finished cell text) with a start offset per row, so no
//    per-row objects or maps are allocated. Cell text is finished
//    during the walk: strings and stringified arrays are CSV-escaped
//    once, numbers and booleans use String() (identical to
//    JSON.stringify for the finite values JSON can hold), null is
//    the empty cell.
//
// 4. Writing rows. Column indices are remapped to sorted order in
//    place. When rows are sparse against the column count (the
//    practice table has ~11 leaves per row across 912 columns),
//    building a 912-cell array per row to join it is mostly work
//    spent on empty cells; instead each row's few leaves are
//    insertion-sorted by column and the line is assembled from
//    slices of one prebuilt comma run plus the cell texts. Dense
//    tables take the plain fill-and-join path. The crossover is
//    picked from the actual leaf density after the walk.

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const names = fs.readdirSync(inDir);
let inName = names[0];
for (let i = 0; i < names.length; i++) {
  if (names[i].endsWith('.in')) { inName = names[i]; break; }
}
const text = fs.readFileSync(inDir + '/' + inName, 'utf8');
const rows = JSON.parse(text);

function escapeCell(s: string): string {
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replaceAll('"', '""') + '"';
  }
  return s;
}

interface PathNode {
  name: string;
  col: number; // -1 until a leaf lands here
  kids: Map<string, PathNode> | null;
}

const colNames: string[] = [];
const colByName = new Map<string, number>();
const pairCols: number[] = [];
const pairVals: string[] = [];
const rowStarts: number[] = [0];
const root: PathNode = { name: '', col: -1, kids: new Map() };

function walk(obj: Record<string, unknown>, node: PathNode): void {
  const keys = Object.keys(obj);
  const kids = node.kids as Map<string, PathNode>;
  const cols = pairCols;
  const vals = pairVals;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = obj[key];
    let kid = kids.get(key);
    if (kid === undefined) {
      kid = { name: node.name ? node.name + '.' + key : key, col: -1, kids: null };
      kids.set(key, kid);
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (kid.kids === null) kid.kids = new Map();
      walk(value as Record<string, unknown>, kid);
    } else {
      if (kid.col < 0) {
        const existing = colByName.get(kid.name);
        if (existing === undefined) {
          kid.col = colNames.length;
          colByName.set(kid.name, kid.col);
          colNames.push(kid.name);
        } else {
          kid.col = existing;
        }
      }
      cols.push(kid.col);
      vals.push(
        value === null ? ''
        : typeof value === 'string' ? escapeCell(value)
        : typeof value === 'object' ? escapeCell(JSON.stringify(value))
        : String(value),
      );
    }
  }
}

for (let r = 0; r < rows.length; r++) {
  walk(rows[r], root);
  rowStarts.push(pairCols.length);
}

// Remap discovery-order column indices to sorted order, in place.
const sorted = colNames.slice().sort();
const remap = new Int32Array(colNames.length);
for (let i = 0; i < sorted.length; i++) remap[colByName.get(sorted[i]) as number] = i;
for (let i = 0; i < pairCols.length; i++) pairCols[i] = remap[pairCols[i]];

const ncols = sorted.length;
const lines: string[] = new Array(rows.length + 1);
lines[0] = sorted.map(escapeCell).join(',');

const avgLeaves = rows.length ? pairCols.length / rows.length : 0;
if (avgLeaves * 3 < ncols) {
  // Sparse rows: assemble each line from comma-run slices + cells.
  const commas = ','.repeat(ncols);
  const emptyRow = ncols ? commas.slice(0, ncols - 1) : '';
  const parts: string[] = [];
  for (let r = 0; r < rows.length; r++) {
    const a = rowStarts[r];
    const b = rowStarts[r + 1];
    if (a === b) { lines[r + 1] = emptyRow; continue; }
    if (b - a === 1) {
      const c = pairCols[a];
      lines[r + 1] = commas.slice(0, c) + pairVals[a] + commas.slice(0, ncols - 1 - c);
      continue;
    }
    // Insertion sort this row's leaves by column; rows are short.
    for (let i = a + 1; i < b; i++) {
      const c = pairCols[i];
      const v = pairVals[i];
      let j = i - 1;
      while (j >= a && pairCols[j] > c) {
        pairCols[j + 1] = pairCols[j];
        pairVals[j + 1] = pairVals[j];
        j--;
      }
      pairCols[j + 1] = c;
      pairVals[j + 1] = v;
    }
    parts.length = 0;
    let prev = pairCols[a];
    parts.push(commas.slice(0, prev), pairVals[a]);
    for (let i = a + 1; i < b; i++) {
      const c = pairCols[i];
      parts.push(commas.slice(0, c - prev), pairVals[i]);
      prev = c;
    }
    parts.push(commas.slice(0, ncols - 1 - prev));
    lines[r + 1] = parts.join('');
  }
} else {
  // Dense rows: fill a reused cell array and join it.
  const cells: string[] = new Array(ncols);
  for (let r = 0; r < rows.length; r++) {
    cells.fill('');
    for (let i = rowStarts[r]; i < rowStarts[r + 1]; i++) {
      cells[pairCols[i]] = pairVals[i];
    }
    lines[r + 1] = cells.join(',');
  }
}

const outName = inName.endsWith('.in') ? inName.slice(0, -3) + '.out' : inName + '.out';
fs.writeFileSync(outDir + '/' + outName, lines.join('\n') + '\n');
