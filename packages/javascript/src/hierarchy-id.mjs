import {shake256} from '@noble/hashes/sha3.js';

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const idLength = 15;
// The existing document IDs consume 25-byte SHAKE blocks in reverse order.
const blockLength = 25;
const encoder = new TextEncoder();

export function allocateHierarchyId(target, ids) {
  // Each child has at most one parent. Use the child to keep the ID stable on reparenting.
  let attempt = 0;
  let id;
  do {
    const seed = encoder.encode(JSON.stringify(['patch-map/hierarchy', target, attempt++]));
    const bytes = shake256.create().update(seed);
    id = '';
    while (id.length < idLength) {
      const block = bytes.xof(blockLength);
      for (let index = block.length - 1; index >= 0 && id.length < idLength; index--) {
        const character = block[index] & 63;
        if (character < alphabet.length) id += alphabet[character];
      }
    }
  } while (ids.has(id));
  ids.add(id);
  return id;
}
