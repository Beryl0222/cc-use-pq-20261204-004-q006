
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { data,profile,times } from './fixture.js';
import { explain,surface } from '../src/operator/surface.js';
import { changes } from '../src/validation/front.js';
import { validation } from '../src/validation/cross.js';
import { compareWithFull,createZoom,refineZoom } from '../src/validation/zoom.js';
import { Reports } from '../src/storage/reports.js';
const obs=data();
const before=surface(obs,profile,times[0],{tile:2,cache:4});
const again=surface(obs,profile,times[0],{tile:12,cache:0});
assert.equal(before.resultHash,again.resultHash);
const after=surface(obs,profile,times[1]);
const front=changes(before,after,{threshold:7,z:.4});
assert.ok(front.counts.cooling>0);
assert.equal(front.counts.outside,2);
const trusted=validation(obs,profile,times[1],'station');
assert.equal(trusted.complete.measured,6);
const probe=explain(obs,profile,times[1],{x:4,y:4,elevation:100});
assert.equal(probe.prediction.state,'estimated');
// Coarse view first, then refine one side, then the other. The final
// hierarchy must agree with the full-resolution change report.
const view=createZoom(before,after,{block:4,threshold:7,z:.4,minimum:1});
assert.ok(view.coarse.blocks.length>0);
assert.equal(view.refined.cells,0);
const left=refineZoom(view,[{x:0,y:0,columns:4,rows:5}],before,after);
assert.equal(compareWithFull(left,before,after).matchesFull,null);
const both=refineZoom(left,[{x:4,y:0,columns:3,rows:5}],before,after);
const checked=compareWithFull(both,before,after);
assert.equal(checked.matchesFull,true);
assert.equal(checked.mismatchedCells,0);
assert.equal(both.refined.cells,both.grid.rows*both.grid.columns);
const root=mkdtempSync(join(tmpdir(),'cold-grid-demo-'));
try {
  new Reports(root).save('first-surface',before);
  const archive=new Reports(root);
  assert.equal(archive.get('first-surface').resultHash,before.resultHash);
  assert.deepEqual(archive.audit(),{entries:1,objects:1});
  console.log(JSON.stringify({cooling:front.counts.cooling,outside:front.counts.outside,regions:front.regions.length,
    stationsValidated:trusted.complete.measured,cacheIndependent:before.resultHash===again.resultHash,
    coarseBlocks:view.coarse.blocks.length,coarseAreas:view.coarse.areas.length,
    refinedCells:both.refined.cells,hierarchyMatchesFull:checked.matchesFull,
    archiveVerified:archive.get('first-surface').resultHash},null,2));
} finally {
  rmSync(root,{recursive:true,force:true});
}
