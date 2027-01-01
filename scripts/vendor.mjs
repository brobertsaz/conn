// Copies browser libraries and fonts out of node_modules and packs the IP-to-country table.
// Run after upgrading any of them: npm run vendor
import {copyFileSync as cp, readFileSync, writeFileSync, mkdirSync} from 'node:fs';
const N = 'node_modules/', V = 'ui/vendor/', D = 'src-tauri/data/';
mkdirSync(V, {recursive: true}); mkdirSync(D, {recursive: true});
cp(N + '@xterm/xterm/lib/xterm.mjs', V + 'xterm.mjs');
cp(N + '@xterm/xterm/css/xterm.css', V + 'xterm.css');
cp(N + '@xterm/addon-fit/lib/addon-fit.mjs', V + 'addon-fit.mjs');
for (const w of [500, 600, 700]) cp(`${N}@fontsource/barlow-condensed/files/barlow-condensed-latin-${w}-normal.woff2`, `${V}barlow-${w}.woff2`);
for (const w of [400, 700]) cp(`${N}@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${w}-normal.woff2`, `${V}mono-${w}.woff2`);
// The licenses require their text to travel with the files.
mkdirSync(V + 'licenses', {recursive: true});
for (const [from, to] of [['@xterm/xterm', 'xterm'], ['@xterm/addon-fit', 'addon-fit'], ['@fontsource/barlow-condensed', 'barlow'], ['@fontsource/jetbrains-mono', 'jetbrains-mono']]) cp(`${N}${from}/LICENSE`, `${V}licenses/${to}.txt`);

// Each record is a range start plus a two-letter country; a range runs to the next record.
// IPv6 keeps only the top 64 bits: nothing is allocated to a country below /64.
function pack(file, bytes, shift) {
  const out = []; let next = 0n, last = '';
  const put = (at, cc) => {
    if (cc === last) return;
    const b = Buffer.alloc(bytes + 2);
    bytes === 4 ? b.writeUInt32BE(Number(at)) : b.writeBigUInt64BE(at);
    b.write(cc, bytes, 'latin1'); out.push(b); last = cc;
  };
  for (const row of readFileSync(file, 'utf8').trim().split('\n')) {
    const [s, e, cc] = row.split(','), from = BigInt(s) >> shift, to = BigInt(e) >> shift;
    if (from > next) put(next, '--');
    put(from, cc.slice(0, 2)); next = to + 1n;
  }
  put(next, '--');
  return Buffer.concat(out);
}
const G = N + '@ip-location-db/geo-whois-asn-country/geo-whois-asn-country-';
writeFileSync(D + 'geo4.bin', pack(G + 'ipv4-num.csv', 4, 0n));
writeFileSync(D + 'geo6.bin', pack(G + 'ipv6-num.csv', 8, 64n));
