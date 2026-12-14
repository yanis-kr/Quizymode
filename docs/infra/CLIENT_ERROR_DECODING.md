# Decoding a client error stack

Production bundles are minified and do not reference their source maps (`sourcemap: "hidden"`, AC 5.6). Stacks in **Admin → Client errors** are stored as the browser sent them. To map a frame back to source, use the maps of the build that was deployed.

## 1. Download the maps

GitHub Actions keeps both artifacts for **90 days**:

| Artifact | Built by | Use it when |
|---|---|---|
| `deployed-web-sourcemaps-<sha>` | Deploy workflow | You know the deployed commit (preferred) |
| `web-sourcemaps-<version>-<run>` | CI workflow | You know only the app version shown on the error card |

```bash
gh run list --workflow deploy.yml --limit 20
gh run download <run-id> -n deployed-web-sourcemaps-<sha> -D maps
```

## 2. Match the frame to a map

A frame such as `at x (https://www.quizymode.com/assets/index-BvA9x2_q.js:12:3456)` or, on WebKit and Firefox, `x@https://www.quizymode.com/assets/index-BvA9x2_q.js:12:3456` needs the file `index-BvA9x2_q.js.map`. The content hash must match exactly; if no such file exists, you downloaded a different build.

A frame without an asset URL (`ra@`, `<anonymous>`, `[native code]`, or the page URL) cannot be decoded.

## 3. Look up the position

Save as `decode-frame.mjs` outside the maps directory. It needs only Node.

```js
import { readFileSync } from "node:fs";
import { SourceMap } from "node:module";

const [mapFile, line, column] = process.argv.slice(2);
const map = new SourceMap(JSON.parse(readFileSync(mapFile, "utf8")));
// Browser stacks count lines and columns from 1; the source map lookup counts from 0.
const entry = map.findEntry(Number(line) - 1, Number(column) - 1);
console.log(
  entry.originalSource
    ? `${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1} ${entry.name ?? ""}`
    : "no mapping"
);
```

```bash
# For a frame ending in index-BvA9x2_q.js:12:3456 (use find if the artifact has subfolders)
node decode-frame.mjs "$(find maps -name 'index-BvA9x2_q.js.map')" 12 3456
```

The result is the source file, line and column (counted from 1) for that frame. Decode each frame separately.
