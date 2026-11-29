'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { HASHES } = require('../../posterr/adapter');
function copyPinned(root) {
  const source = path.resolve(__dirname, '../../../..');
  for (const file of [...Object.keys(HASHES), 'package.json']) {
    const dest = path.join(root, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(source, file), dest);
  }
}
module.exports = { copyPinned };
