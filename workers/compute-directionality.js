// @ts-check
import { Branch, parseJSON } from '../vendor/patristic.mjs';
import { toObject } from './flat-tree.js';
import { debugTime, serve } from './serve.js';

// For each link, whether the tree has its target upstream of its source (1) or not (0).
// Takes the links' source and target IDs and the tree as flat-tree.js's arrays, which
// any depth of tree survives being posted as (#369).
export function directionFlips(sources, targets, flatTree) {
 const n = sources.length;
 const tree = parseJSON(toObject(flatTree));
 let flips = new Uint8Array(n);
 for(let i = 0; i < n; i++){
  const source = tree.getDescendant(sources[i]);
  const target = tree.getDescendant(targets[i]);
  if(source instanceof Branch && target instanceof Branch){
   if(target.sources(source)){
    flips[i] = 1;
   }
  }
 }
 return flips;
}

export function handle(data, post) {
 const start = Date.now();
 const output = directionFlips(data.sources, data.targets, data.tree);
 debugTime('Directionality Inference', start);
 post({output: output.buffer, start: Date.now()}, [output.buffer]);
}

serve(handle);
