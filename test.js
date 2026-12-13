import assert from 'node:assert';
import { parseName, within } from './lib.js';
assert.equal(parseName('2006-08-29 13.00.49.jpg'), new Date(2006, 7, 29, 13, 0, 49) / 1000);
assert.equal(parseName('IMG_20190812_101010.jpg'), new Date(2019, 7, 12, 10, 10, 10) / 1000);
assert.equal(parseName('IMG-20190812-WA0001.jpg'), new Date(2019, 7, 12) / 1000);
assert.equal(parseName('scan0012.jpg'), null);
assert.equal(parseName('DSC_20991231.jpg'), null);
assert(within('Trips/x.jpg', 'Trips') && within('a', '') && !within('Trips2/x.jpg', 'Trips'));
console.log('ok');
