
import assert from 'node:assert/strict';
import test from 'node:test';
import { data,profile,times } from './fixture.js';
import { readDataset,readModel,type Dataset } from '../src/data/contract.js';
import { Observations } from '../src/data/samples.js';
import { surface } from '../src/operator/surface.js';
import { changes } from '../src/validation/front.js';
import { compareWithFull,createZoom,continueZoom,refineZoom } from '../src/validation/zoom.js';

const first='2026-02-01T00:00:00Z';
const second='2026-02-01T06:00:00Z';

function scenario(name:string,grid:{columns:number;rows:number;terrain:(number|null)[]},
  sites:number[][],cold:(x:number,y:number)=>boolean,settings:Parameters<typeof readModel>[0]) {
  const model=readModel(settings);
  const stations=sites.map(([x,y],i)=>({id:'S'+String(i).padStart(2,'0'),x,y,
    elevation:0,zone:'z',noise:.03}));
  const observations=[];
  for(const site of stations) {
    observations.push({station:site.id,time:first,temperature:10,quality:'normal' as const});
    observations.push({station:site.id,time:second,temperature:cold(site.x,site.y)?0:10,
      quality:'normal' as const});
  }
  const dataset:Dataset={id:name,stations,observations,
    grid:{x:0,y:0,dx:1,dy:1,...grid}};
  const obs=new Observations(readDataset(dataset));
  return {obs,before:surface(obs,model,first),after:surface(obs,model,second)};
}

test('one coarse block with two detached parts is split, not painted as one area',()=>{
  const sites=[[4,4],[5,4],[6,4],[7,4],[4,5],[5,5],[6,5],[7,5],[4,6],[5,6],[6,7],[7,7],
    [0,0],[8,8],[0,8],[8,0],[8,4],[4,8],[0,4],[4,0],[8,5],[5,8]];
  const grid={columns:9,rows:9,terrain:new Array(81).fill(100)};
  const cold=(x:number,y:number)=>(x<=5&&y<=5)||(x>=6&&y>=6);
  const {before,after}=scenario('split-parts',grid,sites,cold,
    {id:'p',rangeKm:1.5,crossRangeKm:1.5,sill:4,nugget:.05,lapsePerKm:0,horizonKm:10,
      neighbors:6,minNeighbors:3,maxStdDev:20});
  const view=createZoom(before,after,{block:4,threshold:4,z:.5,minimum:1});
  const split=view.coarse.blocks.find(block=>block.row===1&&block.column===1)!;
  assert.equal(split.tendency,'cooling');
  assert.equal(split.components,2,'the two lobes hit the block in two detached pieces');
  assert.equal(split.state,'split');
  assert.equal(split.certain,false);
  assert.ok((split.difference?.mean??0)<0,'the block average alone looks uniformly cold');
  assert.equal(split.counts.quiet>0,true,'a quiet corridor keeps the pieces apart');
  assert.equal(view.coarse.areas.some(area=>area.first===grid.columns*4+4),false);
  const refined=refineZoom(view,[{x:0,y:0,columns:9,rows:9}],before,after);
  const parts=refined.areas.filter(area=>area.type==='cooling'&&area.cells>=6);
  assert.ok(parts.length>=2,'the two lobes remain separate areas after refinement');
  assert.equal(compareWithFull(refined,before,after).matchesFull,true);
});

test('an off-terrain break band is excluded from usable support and never bridged',()=>{
  const terrain=new Array(7*5).fill(100);
  for(let y=1;y<4;y++) {
    terrain[y*7+3]=null;
  }
  const grid={columns:7,rows:5,terrain};
  const {before,after}=scenario('narrow-break',grid,
    [[0,0],[1,1],[2,2],[4,0],[5,1],[6,2],[0,4],[2,4],[4,4],[6,4]],
    ()=>true,{id:'p',rangeKm:12,crossRangeKm:12,sill:9,nugget:.08,lapsePerKm:0,horizonKm:14,
      neighbors:6,minNeighbors:3,maxStdDev:20});
  const view=createZoom(before,after,{block:4,threshold:4,z:.5,minimum:1});
  const broken=view.coarse.blocks.filter(block=>block.outside>0);
  assert.ok(broken.length>0);
  for(const block of broken) {
    assert.equal(block.coverage,block.inside?block.usable/block.inside:0);
    assert.ok(block.coverage<=1);
    assert.equal(block.counts.outside,block.outside,'outside terrain is reported, not support');
    assert.ok(block.inside<block.cells);
  }
  const refined=refineZoom(view,[{x:0,y:0,columns:7,rows:5}],before,after);
  const breakCells=refined.refined.blocks.flatMap(block=>block.cells)
    .filter(cell=>terrain[cell.row*7+cell.column]===null);
  assert.equal(breakCells.length,3);
  assert.ok(breakCells.every(cell=>cell.state==='outside'&&cell.difference===null));
  const compared=compareWithFull(refined,before,after);
  assert.equal(compared.mismatchedCells,0);
  assert.equal(compared.matchesFull,true);
  assert.ok(refined.areas.every(area=>area.type!=='cooling'||area.cells>0));
});

test('a block with insufficient evidence stays open and is not counted as quiet support',()=>{
  const obs=data();
  const thin={...profile,id:'thin',horizonKm:.01};
  const before=surface(obs,profile,times[0]);
  const alone=surface(obs,thin,times[1]);
  // The change report itself refuses model-mismatched surfaces; the view
  // keeps the same guard rather than inventing a comparison.
  assert.throws(()=>createZoom(before,alone,{block:4,threshold:7,z:.4,minimum:1}),/同一资料/);
  const thinBefore=surface(obs,thin,times[0]);
  const view=createZoom(thinBefore,alone,{block:4,threshold:7,z:.4,minimum:1});
  assert.ok(view.coarse.blocks.every(block=>block.state==='unsupported'));
  assert.equal(view.coarse.blocks.every(block=>block.certain===false),true);
  assert.equal(view.refined.cells,0);
  const refined=refineZoom(view,[{x:0,y:0,columns:7,rows:5}],thinBefore,alone);
  assert.equal(refined.refined.counts.unsupported,33);
  assert.equal(refined.refined.counts.outside,2);
  const full=changes(thinBefore,alone,{threshold:7,z:.4,minimum:1});
  assert.equal(full.counts.unsupported,33);
  assert.equal(compareWithFull(refined,thinBefore,alone).matchesFull,true);
});

test('refining one side then the other reuses blocks and matches the full report',()=>{
  const obs=data();
  const before=surface(obs,profile,times[0]);
  const after=surface(obs,profile,times[1]);
  const view=createZoom(before,after,{block:4,threshold:7,z:.4,minimum:1});
  assert.equal(view.refined.cells,0);
  assert.equal(view.steps.length,0);
  const left=refineZoom(view,[{x:0,y:0,columns:4,rows:5}],before,after);
  const leftFull=compareWithFull(left,before,after);
  assert.equal(leftFull.matchesFull,null,'an untouched side keeps the verdict open');
  assert.ok(leftFull.unrefinedBlocks>0);
  assert.ok(left.refined.cells>0&&left.refined.cells<35);
  const both=refineZoom(left,[{x:4,y:0,columns:3,rows:5}],before,after);
  const otherOrder=refineZoom(refineZoom(view,[{x:4,y:0,columns:3,rows:5}],before,after),
    [{x:0,y:0,columns:4,rows:5}],before,after);
  assert.equal(both.resultHash,otherOrder.resultHash,'viewing order does not change the identity');
  const overlay=refineZoom(left,[{x:0,y:0,columns:7,rows:5}],before,after);
  const step=overlay.steps.at(-1)!;
  assert.equal(step.addedBlocks,2);
  assert.equal(step.reusedBlocks,2);
  assert.equal(step.reusedCells>0,true,'already fetched blocks are not recomputed');
  assert.ok(step.fetched<35);
  const landscape=changes(before,after,{threshold:7,z:.4,minimum:1});
  assert.equal(JSON.stringify(both.refined.counts),JSON.stringify(landscape.counts));
  const full=compareWithFull(both,before,after);
  assert.equal(full.matchesFull,true);
  assert.equal(full.refinedCells,before.grid.rows*before.grid.columns);
});

test('coarse blocks expose ratio and range and never borrow the mean for status',()=>{
  const obs=data();
  const before=surface(obs,profile,times[0]);
  const after=surface(obs,profile,times[1]);
  const view=createZoom(before,after,{block:2,threshold:7,z:.4,minimum:1});
  for(const block of view.coarse.blocks) {
    assert.equal(block.coverage,block.inside?block.usable/block.inside:0);
    assert.ok(block.coverage>=0&&block.coverage<=1);
    assert.equal(block.cells,block.rows*block.columns);
    if(block.difference) {
      assert.ok(block.difference.min<=block.difference.max);
      assert.ok(block.difference.mean>=block.difference.min&&block.difference.mean<=block.difference.max);
    }
  }
  for(const area of view.coarse.areas) {
    assert.ok(area.min<=area.mean&&area.mean<=area.max);
    assert.ok(area.bounds[0]<=area.bounds[1]);
    assert.equal(area.connection,area.certain?'confirmed':'pending');
    assert.ok(area.usable<=area.inside);
  }
  assert.throws(()=>createZoom(after,before,{}),/起始/);
  assert.throws(()=>createZoom(before,surface(obs,{...profile,rangeKm:50},times[1]),{}),/同一资料/);
});

test('serialized views resume from coarse and reject edits or stale surfaces',()=>{
  const obs=data();
  const before=surface(obs,profile,times[0]);
  const after=surface(obs,profile,times[1]);
  const view=createZoom(before,after,{block:3,threshold:7,z:.4,minimum:1});
  const seeded=refineZoom(view,[{x:0,y:0,columns:7,rows:5}],before,after);
  const wire=JSON.parse(JSON.stringify(seeded));
  assert.equal(continueZoom(wire,before,after,{},[]).resultHash,seeded.resultHash);
  const resumed=continueZoom(wire,before,after,{},[]);
  assert.equal(resumed.refined.cells,35);
  assert.equal(compareWithFull(resumed,before,after).matchesFull,true);
  const cut={...wire,refined:{...wire.refined,
    blocks:[{...wire.refined.blocks[0],cells:wire.refined.blocks[0].cells.slice(1)}]}};
  assert.throws(()=>continueZoom(cut,before,after,{},[]),/refined.cells/);
  const shifted={...wire,refined:{...wire.refined,
    blocks:[{...wire.refined.blocks[0],row0:wire.refined.blocks[0].row0+1}]}};
  assert.throws(()=>continueZoom(shifted,before,after,{},[]),/细化块与粗格边界/);
  const wrong={...wire,after:'0'.repeat(64)};
  assert.throws(()=>continueZoom(wrong,before,after,{},[]),/计算结果/);
  assert.throws(()=>continueZoom(wire,before,surface(obs,profile,times[2]),{},[]),
    /计算结果/, 'a different end time cannot inherit this coarse view');
  const later=surface(obs,profile,times[2]);
  const fresh=createZoom(before,later,{block:3,threshold:7,z:.4,minimum:1});
  assert.equal(fresh.to,times[2]);
  assert.equal(fresh.steps.length,0);
});
