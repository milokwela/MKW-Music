#!/bin/bash
# Сборка MKW из src/ в dist/. Запуск из корня репозитория: bash scripts/build.sh 0.36.7 1
# Нужны: bash, node, npx (esbuild ставится сам через npx). Переменная ESBUILD — свой путь к esbuild.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
V=$1; D="${OUT:-$ROOT/dist}"
cd "$ROOT/src"
rm -rf "$D" && mkdir -p "$D"
cp css/*.css js/*.js assets/*.png assets/*.jpg assets/*.svg assets/*.webp manifest.webmanifest firestore.rules $D/
cp "$ROOT/src/mkw-newyear.js" "$D/mkw-newyear.js"
# Search-engine landing page and sitemap are part of the published site.
mkdir -p "$D/news"
cp "$ROOT/src/news/novogodnee-obnovlenie-2026.html" "$D/news/novogodnee-obnovlenie-2026.html"
cp "$ROOT/src/sitemap.xml" "$D/sitemap.xml"
sed 's#css/##g; s#js/app.js#app.js#; s#assets/##g' index.html | sed "s/v=0\\.13\\.[0-9]/v=$V/g" > $D/index.html
cd $D
# 250 ms of silent 8 kHz PCM for the in-app connection test.
node <<'JS'
const b=Buffer.alloc(4044);
b.write('RIFF'); b.writeUInt32LE(4036,4); b.write('WAVEfmt ',8); b.writeUInt32LE(16,16);
b.writeUInt16LE(1,20); b.writeUInt16LE(1,22); b.writeUInt32LE(8000,24);
b.writeUInt32LE(16000,28); b.writeUInt16LE(2,32); b.writeUInt16LE(16,34);
b.write('data',36); b.writeUInt32LE(4000,40);
require('fs').writeFileSync('mkw-check.wav',b);
JS
sed -i 's#assets/##g' manifest.webmanifest *.js
sed -i -E "s#(from '\./[a-z0-9-]+\.js)'#\1?v=$V'#g" *.js
grep -l "assets/" *.js || true
rm -f config.js keys.js firebase-config.js shazam-config.js
cp "$ROOT/README.md" .

echo "{\"v\":\"$(grep -o "VERSION = '[^']*" $ROOT/src/js/changelog.js | cut -d"'" -f2)\"}" > version.json
for f in *.js; do node --check $f || echo BAD $f; done

# ---- 0.31: один файл скриптов и один файл стилей (быстрый старт на телефоне) ----
EB="${ESBUILD:-npx --yes esbuild@0.28.2}"
SRC=$(mktemp -d); cp $ROOT/src/js/*.js $SRC/; sed -i "s#assets/##g" $SRC/*.js
$EB $SRC/app.js --bundle --format=esm --minify --target=es2020 --legal-comments=none --log-level=warning \
  --external:'https://*' --external:./config.js --external:./keys.js --external:./firebase-config.js --external:./shazam-config.js \
  --outfile=$D/app.js
sed -i -E "s#\"\./(config|keys|firebase-config|shazam-config)\.js\"#\"./\1.js?v=$V\"#g" $D/app.js
rm -rf $SRC
CSS=$(grep -o 'href="css/[a-z0-9-]*\.css' $ROOT/src/index.html | sed 's#href="css/##')
( for c in $CSS; do cat $ROOT/src/css/$c; echo; done ) > $D/app.src.css
$EB $D/app.src.css --minify --loader:.css=css --log-level=warning --outfile=$D/app.css
rm $D/app.src.css
node - "$D/index.html" "$V" <<'JS'
const fs = require('fs');
const [p, v] = process.argv.slice(2);
let s = fs.readFileSync(p, 'utf8');
const re = /<link rel="stylesheet" href="[a-z0-9-]+\.css\?v=[^"]*">\n?/g;
const links = s.match(re) || [];
if (links.length) {
  s = s.replace(links[0], `<link rel="stylesheet" href="app.css?v=${v}">\n`);
  for (const l of links.slice(1)) s = s.replace(l, '');
}
fs.writeFileSync(p, s);
JS
# ---- 0.35.8: в сайт кладём только то, что реально грузится ----
( cd $D && for f in *.js; do case $f in app.js|sw.js|lame.min.js|mkw-newyear.js) ;; *) rm -f "$f";; esac; done
  for f in *.css; do [ "$f" = app.css ] || rm -f "$f"; done
  rm -f ic4-*.png mkw-180.png mkw-192.png mkw-512.png mkw-maskable-512.png logo.jpg cat.jpg )
node --check $D/app.js && echo "bundle ok: $(wc -c < $D/app.js) js, $(wc -c < $D/app.css) css"
# Android CI (OUT is its temporary web build) packages these local service logos.
if [ -n "${OUT:-}" ] && [ -d "$ROOT/android/app/src/main" ]; then
  mkdir -p "$ROOT/android/app/src/main/assets/site"
  cp "$D"/import-*.webp "$ROOT/android/app/src/main/assets/site/"
fi

# ---- Publish the freshly built web app to the repository root (GitHub Pages) ----
# The root index.html is the actual public entry point. Keep it in sync with src/
# so the bundled app, winter event module, icons and service-worker cache deploy together.
if [ -z "${OUT:-}" ]; then
  node - "$ROOT/sw.js" "$D/sw.js" "$V" <<'JS'
const fs = require('fs');
const [source, target, version] = process.argv.slice(2);
let sw = fs.readFileSync(source, 'utf8');
if (!/const CACHE = 'mkw-v[^']+';/.test(sw)) {
  throw new Error('Service Worker cache key not found');
}
sw = sw.replace(/const CACHE = 'mkw-v[^']+';/, `const CACHE = 'mkw-v${version}';`);
fs.writeFileSync(target, sw);
JS
  node --check "$D/mkw-newyear.js"
  node --check "$D/sw.js"
  # Replace a plain marker in the static loader; never rewrite or truncate HTML attributes.
  node - "$D/index.html" "$V" <<'JS'
const fs = require('fs');
const [file, version] = process.argv.slice(2);
let html = fs.readFileSync(file, 'utf8');
const marker = '__MKW_WRAPPED_VERSION__';
const count = html.split(marker).length - 1;
if (count !== 1) throw new Error('Expected exactly one Wrapped version marker, found ' + count);
html = html.replace(marker, version);
const start = html.indexOf('id="mkw-wrapped-open"');
const tagEnd = html.indexOf('>', start);
if (start < 0 || tagEnd < 0) throw new Error('Static MKW Wrapped button is missing or incomplete');
const tag = html.slice(start, tagEnd + 1);
if (tag.includes('onclick=')) throw new Error('Wrapped button must not contain an inline handler');
const loaderStart = html.indexOf("button.addEventListener('click'", tagEnd);
const loaderEnd = html.indexOf('</script>', loaderStart);
if (loaderStart < 0 || loaderEnd < 0) throw new Error('Wrapped click loader is missing');
const loader = html.slice(loaderStart, loaderEnd);
for (const required of ['await modulePromise;', 'window.MKWOpenWrapped();']) {
  if (!loader.includes(required)) throw new Error('Wrapped loader is incomplete: missing ' + required);
}
if (!html.includes("./mkw-newyear.js?v=" + version)) throw new Error('Wrapped module version was not updated');
fs.writeFileSync(file, html);
JS
  cp -a "$D"/. "$ROOT"/
  echo "Published MKW Music $V to repository root."
fi

