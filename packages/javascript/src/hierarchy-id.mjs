import {sha512} from '@noble/hashes/sha2.js';
import {customRandom, urlAlphabet} from 'nanoid';

const encoder = new TextEncoder();

export function allocateHierarchyId(target, ids) {
  // Each child has at most one parent. Use the child to keep the ID stable on reparenting.
  let attempt = 0;
  let id;
  do {
    const seed = encoder.encode(JSON.stringify(['patch-map/hierarchy', target, attempt++]));
    const bytes = sha512(seed);
    id = customRandom(urlAlphabet, 21, size => bytes.subarray(0, size))();
  } while (ids.has(id));
  ids.add(id);
  return id;
}
