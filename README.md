# Dotted CSV Flattener

[![make.fun bounty](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/ansyahh/dotted-csv-flattener/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/ansyahh/dotted-csv-flattener/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

A fast nested-JSON-to-CSV flattener built for the
[make.fun "Fastest Nested JSON Flattener to Dotted CSV" bounty](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce).
It reads a JSON array of row objects from `/input/<id>.in`, flattens
nested plain objects into dotted column names (`user.name`, `a.b.c`),
keeps arrays as compact JSON strings, sorts every column name in
JavaScript's default string order, and writes the table to
`/output/<id>.out` as LF-terminated CSV with quotes only where a
field holds a comma, a double quote, CR or LF. Least CPU time wins.

## How it is fast

- One native `JSON.parse` for the whole file — it decodes the
  `\uXXXX` escapes these inputs are full of far faster than a
  hand-written scanner.
- A trie of key paths keyed by short field names: each distinct
  path remembers its full dotted name and column index, so repeat
  rows never rebuild or re-hash a name string. A literal dotted key
  (`{"a.b": 1}`) still shares its column with the nested path `a.b`.
- Leaves are stored as flat parallel arrays (column index, finished
  cell text) with a start offset per row — no per-row objects.
- Sparse rows (the practice table has ~11 leaves per row across 912
  columns) are assembled from slices of one prebuilt comma run plus
  the cell texts, instead of filling and joining a 912-cell array;
  dense tables take the plain fill-and-join path. The choice is made
  from the actual leaf density.

All five public examples, including the 812 KB practice table,
reproduce the reference output byte for byte.

## Run

```sh
node main.ts   # reads /input/<id>.in, writes /output/<id>.out
```

Node.js 22, standard library only, no network.
