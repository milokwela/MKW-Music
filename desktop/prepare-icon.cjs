'use strict';

const fs = require('node:fs');
const path = require('node:path');
const pngToIco = require('png-to-ico');

async function main() {
  const desktopDir = __dirname;
  const candidates = [
    path.resolve(desktopDir, '../src/assets/ic5-512.png'),
    path.resolve(desktopDir, '../ic5-512.png'),
    path.resolve(desktopDir, 'icon.png')
  ];
  const source = candidates.find((candidate) => fs.existsSync(candidate));
  if (!source) {
    throw new Error('Не найдена иконка MKW Music: ожидался src/assets/ic5-512.png');
  }
  const png = fs.readFileSync(source);
  fs.writeFileSync(path.join(desktopDir, 'icon.png'), png);
  const ico = await pngToIco(png);
  fs.writeFileSync(path.join(desktopDir, 'icon.ico'), ico);
  console.log('Иконка подготовлена из:', source);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
