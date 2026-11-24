import {shake256} from '@noble/hashes/sha3.js';
import {customRandom} from 'nanoid';

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const encoder = new TextEncoder();

export function allocateHierarchyId(target, ids) {
  // Each child has at most one parent. Use the child to keep the ID stable on reparenting.
  let attempt = 0;
  let id;
  do {
    const seed = encoder.encode(JSON.stringify(['patch-map/hierarchy', target, attempt++]));
    const bytes = shake256.create().update(seed);
    id = customRandom(alphabet, 15, size => bytes.xof(size))();
  } while (ids.has(id));
  ids.add(id);
  return id;
}
