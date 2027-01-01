// @capacitor/cli 6 calls `tar` through a default export, which tar 7+ removed.
// The `tar` override in package.json forces a patched tar 8, so without this
// `cap sync` crashes with "Cannot read properties of undefined (reading 'extract')".
// Remove this file, and the postinstall script, after upgrading to Capacitor 8.
const fs = require('node:fs');

const file = require.resolve('@capacitor/cli/dist/util/template.js', {
  paths: [process.cwd()],
});
const before = 'tslib_1.__importDefault(require("tar"))';
const after = '{ default: require("tar") }';
const source = fs.readFileSync(file, 'utf8');

if (source.includes(before)) {
  fs.writeFileSync(file, source.replace(before, after));
} else if (!source.includes(after)) {
  throw new Error(
    `${file} has changed. Check whether tools/patch-capacitor-tar.cjs is still needed.`,
  );
}
