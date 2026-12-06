
import { integer,number,object,records,requireThat,type Grid } from '../data/contract.js';
import { hash } from '../data/samples.js';
import { assess,adjacent,cellStates,changes,type Cell,type CellState,type ZoneType } from './front.js';
import { type Surface } from '../operator/surface.js';

export interface ZoomOptions {
  block?:number;
  threshold?:number;
  z?:number;
  minimum?:number;
  diagonal?:boolean;
}

export interface Settings {
  block:number;
  threshold:number;
  z:number;
  minimum:number;
  diagonal:boolean;
}

export type CoarseState='outside'|'unsupported'|'quiet'|'cooling'|'warming'|
  'possible-cooling'|'possible-warming'|'mixed'|'split';

export interface Extent {
  row:number;
  column:number;
  row0:number;
  col0:number;
  rows:number;
  columns:number;
}

export interface Difference {
  mean:number;
  min:number;
  max:number;
}

export interface CoarseBlock extends Extent {
  cells:number;
  inside:number;
  outside:number;
  usable:number;
  unavailable:number;
  coverage:number;
  state:CoarseState;
  tendency:ZoneType|null;
  components:number|null;
  certain:boolean;
  counts:Record<CellState,number>;
  difference:Difference|null;
  bounds:[number,number]|null;
  leastOverlap:number|null;
}

export interface CoarseArea {
  id:string;
  type:ZoneType;
  first:number;
  certain:boolean;
  connection:'confirmed'|'pending';
  blocks:number;
  baseCells:number;
  inside:number;
  usable:number;
  outside:number;
  coverage:number;
  x:number;
  y:number;
  columns:number;
  rows:number;
  mean:number;
  min:number;
  max:number;
  peak:number;
  bounds:[number,number];
  leastOverlap:number|null;
}

export interface RefinedCell {
  row:number;
  column:number;
  state:CellState;
  difference:number|null;
  bounds:[number,number]|null;
  stationOverlap:number|null;
}

export interface RefinedBlock extends Extent {
  cells:RefinedCell[];
}

export interface CompositeArea {
  id:string;
  type:ZoneType;
  first:number;
  certain:boolean;
  connection:'confirmed'|'pending';
  units:number;
  blocks:number;
  refinedUnits:number;
  cells:number;
  usable:number;
  outside:number;
  coverage:number;
  x:number;
  y:number;
  columns:number;
  rows:number;
  mean:number;
  min:number;
  max:number;
  peak:number;
  bounds:[number,number];
  leastOverlap:number|null;
}

export interface Selection {
  x:number;
  y:number;
  columns:number;
  rows:number;
}

export interface RefineStep {
  selection:Selection;
  selectedBlocks:number;
  addedBlocks:number;
  reusedBlocks:number;
  fetched:number;
  reusedCells:number;
  resolvedCells:number;
  areas:number;
}

export interface AreaSignature {
  type:ZoneType;
  first:number;
  cells:number;
  x:number;
  y:number;
  columns:number;
  rows:number;
}

export interface FullComparison {
  refinedCells:number;
  mismatchedCells:number;
  fullyResolved:boolean;
  unrefinedBlocks:number;
  countsMatch:boolean|null;
  areasMatch:boolean;
  matchesFull:boolean|null;
  refinedAreas:AreaSignature[];
  fullAreas:AreaSignature[];
}

export interface CoarseReport {
  version:1;
  data:string;
  model:string;
  from:string;
  to:string;
  before:string;
  after:string;
  grid:Grid;
  settings:Settings;
  coarse:{
    rows:number;
    columns:number;
    blocks:CoarseBlock[];
    areas:CoarseArea[];
    counts:Record<CoarseState,number>;
    scanned:number;
  };
  refined:{
    blocks:RefinedBlock[];
    cells:number;
    counts:Record<CellState,number>;
  };
  areas:CompositeArea[];
  steps:RefineStep[];
  runtime:{fetched:number;reused:number;coarseCells:number};
  resultHash:string;
}

interface Entity {
  state:CellState;
  refined:boolean;
  inside:number;
  outside:number;
  usable:number;
  weighted:number;
  min:number;
  max:number;
  low:number;
  high:number;
  leastOverlap:number|null;
  certain:boolean;
}

interface Composed {
  areas:CompositeArea[];
  counts:Record<CellState,number>;
  refinedCells:number;
}

const emptyCellCounts=():Record<CellState,number>=>({
  outside:0,unsupported:0,'possible-cooling':0,cooling:0,'possible-warming':0,warming:0,quiet:0,
});

const emptyCoarseCounts=():Record<CoarseState,number>=>({
  outside:0,unsupported:0,quiet:0,cooling:0,warming:0,'possible-cooling':0,
  'possible-warming':0,mixed:0,split:0,
});

const confirmedStates:ReadonlySet<CellState>=new Set(['cooling','warming']);
const zoneStates:ReadonlySet<CoarseState>=new Set(['cooling','warming','possible-cooling','possible-warming']);

function family(state:CellState):boolean {
  return state==='cooling' || state==='warming' || state==='possible-cooling' || state==='possible-warming';
}

function settingsOf(options:ZoomOptions):Settings {
  return {
    block:integer(options.block??4,1,256,'block'),
    threshold:number(options.threshold??8,.01,70,'threshold'),
    z:number(options.z??1.96,.1,8,'z'),
    minimum:integer(options.minimum??1,1,65536,'minimum'),
    diagonal:Boolean(options.diagonal),
  };
}

function compatible(before:Surface,after:Surface):void {
  requireThat(before.time<after.time,'time','起始时刻须早于结束时刻');
  requireThat(before.dataHash===after.dataHash && before.modelHash===after.modelHash
    && hash(before.grid)===hash(after.grid),'surface','两个时刻必须来自同一资料、模型与网格');
  requireThat(before.values.length===before.grid.columns*before.grid.rows
    && after.values.length===after.grid.columns*after.grid.rows,'surface','网格和数值不一致');
}

function blockExtents(grid:Grid,block:number):Extent[] {
  const rows=Math.ceil(grid.rows/block);
  const columns=Math.ceil(grid.columns/block);
  const out:Extent[]=[];
  for(let row=0;row<rows;row++) {
    for(let column=0;column<columns;column++) {
      out.push({row,column,row0:row*block,col0:column*block,
        rows:Math.min(block,grid.rows-row*block),columns:Math.min(block,grid.columns-column*block)});
    }
  }
  return out;
}

function dimensions(grid:Grid,block:number):{rows:number;columns:number} {
  return {rows:Math.ceil(grid.rows/block),columns:Math.ceil(grid.columns/block)};
}

function componentCount(extent:Extent,states:ReadonlySet<CellState>,diagonal:boolean,cells:Cell[]):number {
  const touched=new Uint8Array(extent.rows*extent.columns);
  const queue=new Int32Array(extent.rows*extent.columns);
  let count=0;
  for(let y=0;y<extent.rows;y++) {
    for(let x=0;x<extent.columns;x++) {
      const local=y*extent.columns+x;
      if(touched[local] || !states.has(cells[local].state)) {
        continue;
      }
      count++;
      let size=1;
      queue[0]=local;
      touched[local]=1;
      for(let read=0;read<size;read++) {
        const index=queue[read];
        const cx=index%extent.columns;
        const cy=Math.floor(index/extent.columns);
        for(let dy=-1;dy<=1;dy++) {
          for(let dx=-1;dx<=1;dx++) {
            if((dx===0 && dy===0) || (!diagonal && dx!==0 && dy!==0)) {
              continue;
            }
            const xx=cx+dx;
            const yy=cy+dy;
            if(xx<0 || yy<0 || xx>=extent.columns || yy>=extent.rows) {
              continue;
            }
            const next=yy*extent.columns+xx;
            if(!touched[next] && states.has(cells[next].state)) {
              touched[next]=1;
              queue[size++]=next;
            }
          }
        }
      }
    }
  }
  return count;
}

function classify(counts:Record<CellState,number>,inside:number,usable:number,
  components:number|null):{state:CoarseState;certain:boolean} {
  if(inside===0) {
    return {state:'outside',certain:false};
  }
  if(usable===0) {
    return {state:'unsupported',certain:false};
  }
  const cool=counts.cooling+counts['possible-cooling'];
  const warm=counts.warming+counts['possible-warming'];
  if(cool===0 && warm===0) {
    // A block counts as proved quiet only when every in-terrain cell it
    // contains is usable and quiet. Missing support leaves the block open.
    return {state:'quiet',certain:usable===inside && counts.quiet===usable};
  }
  if(cool>0 && warm>0) {
    return {state:'mixed',certain:false};
  }
  const direction:ZoneType=cool>0?'cooling':'warming';
  if(components!==null && components>1) {
    // Two detached pieces of the same direction never become one area just
    // because the block average is cool.
    return {state:'split',certain:false};
  }
  const confirmed=direction==='cooling'?counts.cooling:counts.warming;
  if(usable===inside && confirmed===usable) {
    return {state:direction,certain:true};
  }
  return {state:direction==='cooling'?'possible-cooling':'possible-warming',certain:false};
}

interface BlockSummary {
  block:CoarseBlock;
  members:Uint8Array;
}

function summarizeBlock(before:Surface,after:Surface,extent:Extent,settings:Settings):BlockSummary {
  const grid=before.grid;
  const cells:Cell[]=[];
  const counts=emptyCellCounts();
  let outside=0;
  let inside=0;
  let usable=0;
  let sum=0;
  let minimum=Infinity;
  let maximum=-Infinity;
  let lower=Infinity;
  let upper=-Infinity;
  let leastOverlap=Infinity;
  for(let y=0;y<extent.rows;y++) {
    for(let x=0;x<extent.columns;x++) {
      const offset=(extent.row0+y)*grid.columns+(extent.col0+x);
      const item=assess(before,after,offset,settings.threshold,settings.z);
      cells.push(item);
      counts[item.state]++;
      if(item.state==='outside') {
        outside++;
        continue;
      }
      inside++;
      if(item.difference===null) {
        continue;
      }
      usable++;
      sum+=item.difference;
      minimum=Math.min(minimum,item.difference);
      maximum=Math.max(maximum,item.difference);
      lower=Math.min(lower,item.bounds![0]);
      upper=Math.max(upper,item.bounds![1]);
      if(item.stationOverlap!==null) {
        leastOverlap=Math.min(leastOverlap,item.stationOverlap);
      }
    }
  }
  const cool=counts.cooling+counts['possible-cooling'];
  const warm=counts.warming+counts['possible-warming'];
  let tendency:ZoneType|null=null;
  if(cool>0 && warm===0) {
    tendency='cooling';
  } else if(warm>0 && cool===0) {
    tendency='warming';
  }
  const grouping:CellState[]=tendency==='cooling'?['cooling','possible-cooling']:
    ['warming','possible-warming'];
  const components=tendency===null?null:componentCount(extent,new Set(grouping),settings.diagonal,cells);
  const {state,certain}=classify(counts,inside,usable,components);
  const block:CoarseBlock={
    ...extent,cells:extent.rows*extent.columns,inside,outside,usable,unavailable:inside-usable,
    coverage:inside?usable/inside:0,state,tendency,components,certain,counts,
    difference:usable?{mean:sum/usable,min:minimum,max:maximum}:null,
    bounds:usable?[lower,upper]:null,
    leastOverlap:leastOverlap===Infinity?null:leastOverlap,
  };
  const members=new Uint8Array(extent.rows*extent.columns);
  if(tendency!==null) {
    const allowed=new Set<CellState>(grouping);
    for(let i=0;i<cells.length;i++) {
      members[i]=allowed.has(cells[i].state)?1:0;
    }
  }
  return {block,members};
}

function inMembers(members:Uint8Array,block:Extent,row:number,column:number):boolean {
  if(row<block.row0 || column<block.col0 || row>=block.row0+block.rows || column>=block.col0+block.columns) {
    return false;
  }
  return members[(row-block.row0)*block.columns+(column-block.col0)]===1;
}

// Two neighbouring coarse blocks are joined only when base cells of the
// shared zone family actually touch across their common boundary. A block
// average never stands in for that contact.
function touches(a:Extent,left:Uint8Array,b:Extent,right:Uint8Array,
  dx:number,dy:number,diagonal:boolean):boolean {
  const vertical=dy!==0;
  const horizontal=dx!==0;
  if(vertical && horizontal) {
    if(!diagonal) {
      return false;
    }
    const row=dy>0?a.row0+a.rows-1:a.row0;
    const column=dx>0?a.col0+a.columns-1:a.col0;
    return inMembers(left,a,row,column) && inMembers(right,b,row+dy,column+dx);
  }
  if(vertical) {
    const row=dy>0?a.row0+a.rows-1:a.row0;
    const other=row+dy;
    const start=Math.max(a.col0,b.col0);
    const end=Math.min(a.col0+a.columns,b.col0+b.columns)-1;
    for(let column=start;column<=end;column++) {
      if(inMembers(left,a,row,column) && inMembers(right,b,other,column)) {
        return true;
      }
    }
    return false;
  }
  const column=dx>0?a.col0+a.columns-1:a.col0;
  const other=column+dx;
  const start=Math.max(a.row0,b.row0);
  const end=Math.min(a.row0+a.rows,b.row0+b.rows)-1;
  for(let row=start;row<=end;row++) {
    if(inMembers(left,a,row,column) && inMembers(right,b,row,other)) {
      return true;
    }
  }
  return false;
}

function coarseAreas(grid:Grid,blocks:CoarseBlock[],members:Uint8Array[],
  coarseRows:number,coarseColumns:number,settings:Settings):CoarseArea[] {
  const visited=new Uint8Array(blocks.length);
  const queue=new Int32Array(blocks.length);
  const found:CoarseArea[]=[];
  for(let start=0;start<blocks.length;start++) {
    const first=blocks[start];
    if(visited[start] || !zoneStates.has(first.state)) {
      continue;
    }
    const type=first.state as ZoneType;
    let size=0;
    let baseCells=0;
    let inside=0;
    let usable=0;
    let outside=0;
    let firstOffset=grid.columns*grid.rows;
    let minimumX=grid.columns;
    let maximumX=-1;
    let minimumY=grid.rows;
    let maximumY=-1;
    let weighted=0;
    let weight=0;
    let low=Infinity;
    let high=-Infinity;
    let peak=0;
    let le=Infinity;
    let allCertain=true;
    visited[start]=1;
    queue[size++]=start;
    for(let read=0;read<size;read++) {
      const index=queue[read];
      const block=blocks[index];
      const offset=block.row0*grid.columns+block.col0;
      firstOffset=Math.min(firstOffset,offset);
      minimumX=Math.min(minimumX,block.col0);
      maximumX=Math.max(maximumX,block.col0+block.columns-1);
      minimumY=Math.min(minimumY,block.row0);
      maximumY=Math.max(maximumY,block.row0+block.rows-1);
      baseCells+=block.cells;
      inside+=block.inside;
      outside+=block.outside;
      usable+=block.usable;
      allCertain=allCertain && block.certain;
      if(block.difference) {
        weighted+=block.difference.mean*block.usable;
        weight+=block.usable;
        peak=Math.max(peak,Math.abs(block.difference.min),Math.abs(block.difference.max));
      }
      if(block.bounds) {
        low=Math.min(low,block.bounds[0]);
        high=Math.max(high,block.bounds[1]);
      }
      if(block.leastOverlap!==null) {
        le=Math.min(le,block.leastOverlap);
      }
      adjacent(index,coarseColumns,coarseRows,settings.diagonal,next=>{
        if(visited[next] || blocks[next].state!==type) {
          return;
        }
        const rowB=blocks[next].row;
        const columnB=blocks[next].column;
        if(touches(block,members[index],blocks[next],members[next],
          columnB-block.column,rowB-block.row,settings.diagonal)) {
          visited[next]=1;
          queue[size++]=next;
        }
      });
    }
    if(size>=settings.minimum) {
      found.push({id:type+'-'+firstOffset,type,first:firstOffset,certain:allCertain,
        connection:allCertain?'confirmed':'pending',blocks:size,baseCells,inside,usable,outside,
        coverage:inside?usable/inside:0,x:minimumX,y:minimumY,
        columns:maximumX-minimumX+1,rows:maximumY-minimumY+1,
        mean:weight?weighted/weight:0,min:low,max:high,peak,bounds:[low,high],
        leastOverlap:le===Infinity?null:le});
    }
  }
  found.sort((a,b)=>b.baseCells-a.baseCells || a.first-b.first);
  return found;
}

function blockKey(row:number,column:number):string {
  return row+':'+column;
}

function refinedCellsFor(before:Surface,after:Surface,extent:Extent,settings:Settings):RefinedBlock {
  const grid=before.grid;
  const cells:RefinedCell[]=[];
  for(let y=0;y<extent.rows;y++) {
    for(let x=0;x<extent.columns;x++) {
      const row=extent.row0+y;
      const column=extent.col0+x;
      const offset=row*grid.columns+column;
      const item=assess(before,after,offset,settings.threshold,settings.z);
      cells.push({row,column,state:item.state,difference:item.difference,bounds:item.bounds,
        stationOverlap:item.stationOverlap});
    }
  }
  return {...extent,cells};
}

function coarseEntity(block:CoarseBlock):Entity {
  return {
    state:block.state as CellState,refined:false,inside:block.inside,outside:block.outside,
    usable:block.usable,weighted:block.difference?block.difference.mean*block.usable:0,
    min:block.difference?.min??0,max:block.difference?.max??0,
    low:block.bounds?.[0]??0,high:block.bounds?.[1]??0,leastOverlap:block.leastOverlap,
    certain:block.certain,
  };
}

function refinedEntity(state:CellState,cells:RefinedCell[]):Entity {
  let weighted=0;
  let usable=0;
  let min=Infinity;
  let max=-Infinity;
  let low=Infinity;
  let high=-Infinity;
  let leastOverlap=Infinity;
  for(const item of cells) {
    if(item.difference===null) {
      continue;
    }
    usable++;
    weighted+=item.difference;
    min=Math.min(min,item.difference);
    max=Math.max(max,item.difference);
    low=Math.min(low,item.bounds![0]);
    high=Math.max(high,item.bounds![1]);
    if(item.stationOverlap!==null) {
      leastOverlap=Math.min(leastOverlap,item.stationOverlap);
    }
  }
  return {state,refined:true,inside:cells.length,outside:0,usable,weighted,
    min:usable?min:0,max:usable?max:0,low:usable?low:0,high:usable?high:0,
    leastOverlap:leastOverlap===Infinity?null:leastOverlap,
    certain:cells.every(item=>confirmedStates.has(item.state))};
}

function compose(grid:Grid,blocks:CoarseBlock[],refined:ReadonlyMap<string,RefinedBlock>,
  settings:Settings):Composed {
  const count=grid.rows*grid.columns;
  const cellLabels=new Int32Array(count).fill(-1);
  const cellStates=new Array<CellState|undefined>(count);
  const counts=emptyCellCounts();
  const entities:Entity[]=[];
  let refinedCells=0;
  for(const block of blocks) {
    const stored=refined.get(blockKey(block.row,block.column));
    if(!stored) {
      if(!zoneStates.has(block.state)) {
        continue;
      }
      const id=entities.length;
      entities.push(coarseEntity(block));
      for(let y=0;y<block.rows;y++) {
        for(let x=0;x<block.columns;x++) {
          const offset=(block.row0+y)*grid.columns+(block.col0+x);
          if(grid.terrain[offset]!==null) {
            cellLabels[offset]=id;
            cellStates[offset]=block.state as CellState;
          }
        }
      }
      continue;
    }
    refinedCells+=stored.cells.length;
    for(const item of stored.cells) {
      counts[item.state]++;
    }
    // Inside one refined block, detached pieces of the same exact state stay
    // separate. A shared coarse neighbour can later join them only across the
    // common grid edge, never because of a block-average.
    const local=new Uint8Array(stored.rows*stored.columns);
    const queue=new Int32Array(stored.rows*stored.columns);
    const at=(y:number,x:number)=>stored.cells[y*stored.columns+x];
    for(let y=0;y<stored.rows;y++) {
      for(let x=0;x<stored.columns;x++) {
        const localIndex=y*stored.columns+x;
        const state=at(y,x).state;
        if(local[localIndex] || !family(state)) {
          continue;
        }
        const members:RefinedCell[]=[];
        let size=0;
        local[localIndex]=1;
        queue[size++]=localIndex;
        for(let read=0;read<size;read++) {
          const index=queue[read];
          const cx=index%stored.columns;
          const cy=Math.floor(index/stored.columns);
          members.push(at(cy,cx));
          for(let dy=-1;dy<=1;dy++) {
            for(let dx=-1;dx<=1;dx++) {
              if((dx===0 && dy===0) || (!settings.diagonal && dx!==0 && dy!==0)) {
                continue;
              }
              const xx=cx+dx;
              const yy=cy+dy;
              if(xx<0 || yy<0 || xx>=stored.columns || yy>=stored.rows) {
                continue;
              }
              const next=yy*stored.columns+xx;
              if(!local[next] && at(yy,xx).state===state) {
                local[next]=1;
                queue[size++]=next;
              }
            }
          }
        }
        const id=entities.length;
        entities.push(refinedEntity(state,members));
        for(const member of members) {
          cellLabels[member.row*grid.columns+member.column]=id;
          cellStates[member.row*grid.columns+member.column]=state;
        }
      }
    }
  }
  const visited=new Uint8Array(count);
  const queue=new Int32Array(count);
  const found:CompositeArea[]=[];
  for(let start=0;start<count;start++) {
    if(visited[start] || cellLabels[start]<0) {
      continue;
    }
    const state=cellStates[start]!;
    const touched=new Set<number>();
    let size=0;
    let first=start;
    let minimumX=grid.columns;
    let maximumX=-1;
    let minimumY=grid.rows;
    let maximumY=-1;
    visited[start]=1;
    queue[size++]=start;
    for(let read=0;read<size;read++) {
      const index=queue[read];
      const x=index%grid.columns;
      const y=Math.floor(index/grid.columns);
      first=Math.min(first,index);
      minimumX=Math.min(minimumX,x);
      maximumX=Math.max(maximumX,x);
      minimumY=Math.min(minimumY,y);
      maximumY=Math.max(maximumY,y);
      touched.add(cellLabels[index]);
      adjacent(index,grid.columns,grid.rows,settings.diagonal,next=>{
        if(!visited[next] && cellLabels[next]>=0 && cellStates[next]===state) {
          visited[next]=1;
          queue[size++]=next;
        }
      });
    }
    let cells=0;
    let usable=0;
    let outside=0;
    let weighted=0;
    let low=Infinity;
    let high=-Infinity;
    let peak=0;
    let le=Infinity;
    let blocksCount=0;
    let refinedUnits=0;
    let certain=true;
    for(const id of touched) {
      const entity=entities[id];
      cells+=entity.inside;
      outside+=entity.outside;
      usable+=entity.usable;
      weighted+=entity.weighted;
      low=Math.min(low,entity.low);
      high=Math.max(high,entity.high);
      peak=Math.max(peak,Math.abs(entity.min),Math.abs(entity.max));
      if(entity.leastOverlap!==null) {
        le=Math.min(le,entity.leastOverlap);
      }
      if(entity.refined) {
        refinedUnits++;
      } else {
        blocksCount++;
      }
      certain=certain && entity.certain;
    }
    const connection=certain?'confirmed':'pending';
    if(cells>=settings.minimum) {
      found.push({id:state+'-'+first,type:state as ZoneType,first,certain,connection,
        units:touched.size,blocks:blocksCount,refinedUnits,cells,usable,outside,
        coverage:cells?usable/cells:0,x:minimumX,y:minimumY,
        columns:maximumX-minimumX+1,rows:maximumY-minimumY+1,
        mean:usable?weighted/usable:0,min:low,max:high,peak,bounds:[low,high],
        leastOverlap:le===Infinity?null:le});
    }
  }
  found.sort((a,b)=>b.cells-a.cells || a.first-b.first);
  return {areas:found,counts,refinedCells};
}

function semantic(report:Omit<CoarseReport,'resultHash'>):unknown {
  return {version:report.version,data:report.data,model:report.model,from:report.from,to:report.to,
    before:report.before,after:report.after,grid:report.grid,settings:report.settings,
    coarse:{rows:report.coarse.rows,columns:report.coarse.columns,blocks:report.coarse.blocks,
      areas:report.coarse.areas},
    refined:{blocks:report.refined.blocks,counts:report.refined.counts},areas:report.areas};
}

function withHash(report:Omit<CoarseReport,'resultHash'>):CoarseReport {
  return {...report,resultHash:hash(semantic(report))};
}

function selectedExtents(grid:Grid,settings:Settings,selection:Selection):Extent[] {
  const x=integer(selection.x,0,grid.columns-1,'selection.x');
  const y=integer(selection.y,0,grid.rows-1,'selection.y');
  const columns=integer(selection.columns,1,grid.columns-x,'selection.columns');
  const rows=integer(selection.rows,1,grid.rows-y,'selection.rows');
  const firstRow=Math.floor(y/settings.block);
  const lastRow=Math.floor((y+rows-1)/settings.block);
  const firstColumn=Math.floor(x/settings.block);
  const lastColumn=Math.floor((x+columns-1)/settings.block);
  return blockExtents(grid,settings.block).filter(extent=>
    extent.row>=firstRow && extent.row<=lastRow && extent.column>=firstColumn && extent.column<=lastColumn);
}

function build(before:Surface,after:Surface,settings:Settings,seeds:RefinedBlock[],
  priorSteps:RefineStep[],selections:Selection[],priorFetched:number,priorReused:number):CoarseReport {
  compatible(before,after);
  const grid=before.grid;
  const blocks=blockExtents(grid,settings.block).map(extent=>
    summarizeBlock(before,after,extent,settings));
  const counts=emptyCoarseCounts();
  for(const item of blocks) {
    counts[item.block.state]++;
  }
  const size=dimensions(grid,settings.block);
  const summary=coarseAreas(grid,blocks.map(item=>item.block),blocks.map(item=>item.members),
    size.rows,size.columns,settings);
  const refined=new Map(seeds.map(block=>[blockKey(block.row,block.column),block]));
  const steps:RefineStep[]=[...priorSteps];
  let fetched=priorFetched;
  let reused=priorReused;
  for(const selection of selections) {
    const selected=selectedExtents(grid,settings,selection);
    let added=0;
    let kept=0;
    let newCells=0;
    let keptCells=0;
    for(const extent of selected) {
      const key=blockKey(extent.row,extent.column);
      const existing=refined.get(key);
      if(existing) {
        kept++;
        keptCells+=existing.cells.length;
        continue;
      }
      const item=refinedCellsFor(before,after,extent,settings);
      refined.set(key,item);
      added++;
      newCells+=item.cells.length;
    }
    fetched+=newCells;
    reused+=keptCells;
    const merged=compose(grid,blocks.map(item=>item.block),refined,settings);
    steps.push({selection:{x:selection.x,y:selection.y,columns:selection.columns,rows:selection.rows},
      selectedBlocks:selected.length,addedBlocks:added,reusedBlocks:kept,fetched:newCells,
      reusedCells:keptCells,resolvedCells:merged.refinedCells,areas:merged.areas.length});
  }
  const merged=compose(grid,blocks.map(item=>item.block),refined,settings);
  const stored=[...refined.values()].sort((a,b)=>a.row-b.row || a.column-b.column);
  return withHash({
    version:1,data:before.dataHash,model:before.model,from:before.time,to:after.time,
    before:before.resultHash,after:after.resultHash,grid,settings,
    coarse:{rows:size.rows,columns:size.columns,blocks:blocks.map(item=>item.block),areas:summary,counts,
      scanned:grid.rows*grid.columns},
    refined:{blocks:stored,cells:stored.reduce((n,b)=>n+b.cells.length,0),counts:{...merged.counts}},
    areas:merged.areas,steps,
    runtime:{fetched,reused,coarseCells:grid.rows*grid.columns},
  });
}

function check(actual:unknown,expected:unknown,field:string):void {
  requireThat(actual===expected,field,'粗图与当前资料、模型或计算结果不一致');
}

export function createZoom(before:Surface,after:Surface,options:ZoomOptions={}):CoarseReport {
  return build(before,after,settingsOf(options),[],[],[],0,0);
}

export function refineZoom(report:CoarseReport,selections:Selection[],
  before:Surface,after:Surface):CoarseReport {
  compatible(before,after);
  requireThat(Array.isArray(selections) && selections.length<=64,'selections','细化区域过多');
  requireThat(report.version===1,'report','粗图版本无效');
  check(report.data,before.dataHash,'data');
  check(report.model,before.model,'model');
  check(report.from,before.time,'from');
  check(report.to,after.time,'to');
  check(report.before,before.resultHash,'before');
  check(report.after,after.resultHash,'after');
  return build(before,after,report.settings,report.refined.blocks,report.steps,selections,
    report.runtime.fetched,report.runtime.reused);
}

function adopt(raw:unknown,grid:Grid,settings:Settings):RefinedBlock {
  const item=object(raw,'refined.block');
  const row=integer(item.row,0,Math.ceil(grid.rows/settings.block)-1,'refined.row');
  const column=integer(item.column,0,Math.ceil(grid.columns/settings.block)-1,'refined.column');
  const row0=row*settings.block;
  const col0=column*settings.block;
  const rows=Math.min(settings.block,grid.rows-row0);
  const columns=Math.min(settings.block,grid.columns-col0);
  requireThat(item.row0===row0 && item.col0===col0 && item.rows===rows && item.columns===columns,
    'refined','细化块与粗格边界不一致');
  const list=records(item.cells,rows*columns,rows*columns,'refined.cells');
  const cells=list.map((value,i)=>cellAt(value,row0+Math.floor(i/columns),col0+i%columns));
  return {row,column,row0,col0,rows,columns,cells};
}

function cellAt(raw:unknown,row:number,column:number):RefinedCell {
  const item=object(raw,'refined.cell');
  const state=item.state;
  requireThat(typeof state==='string' && cellStates.includes(state as CellState),
    'refined.state','细化格缺少变化状态');
  const difference=item.difference===undefined || item.difference===null?null:
    number(item.difference,-1e9,1e9,'refined.difference');
  const bounds=item.bounds===undefined || item.bounds===null?null:[
    number((item.bounds as unknown[])[0],-1e9,1e9,'refined.bounds'),
    number((item.bounds as unknown[])[1],-1e9,1e9,'refined.bounds')] as [number,number];
  requireThat(state!=='outside' || (difference===null && bounds===null),
    'refined.state','地形外格不能携带变化');
  const overlap=item.stationOverlap===undefined || item.stationOverlap===null?null:
    integer(item.stationOverlap,0,32,'refined.stationOverlap');
  return {row,column,state:state as CellState,difference,bounds,stationOverlap:overlap};
}

export function continueZoom(raw:unknown,before:Surface,after:Surface,
  options:ZoomOptions={},selections:Selection[]=[]):CoarseReport {
  compatible(before,after);
  const row=object(raw,'report');
  requireThat(row.version===1,'report','粗图版本无效');
  const settings=row.settings===undefined?settingsOf(options):{
    block:integer(object(row.settings,'settings').block,1,256,'block'),
    threshold:number(object(row.settings,'settings').threshold,.01,70,'threshold'),
    z:number(object(row.settings,'settings').z,.1,8,'z'),
    minimum:integer(object(row.settings,'settings').minimum,1,65536,'minimum'),
    diagonal:Boolean(object(row.settings,'settings').diagonal),
  };
  const live=build(before,after,settings,[],[],[],0,0);
  check(live.data,row.data,'data');
  check(live.model,row.model,'model');
  check(live.from,row.from,'from');
  check(live.to,row.to,'to');
  check(live.before,row.before,'before');
  check(live.after,row.after,'after');
  const earlier=object(row.refined,'refined');
  const seeds=records(earlier.blocks,0,65536,'refined.blocks').map(item=>adopt(item,live.grid,settings));
  const runtime=row.runtime===undefined?{fetched:0,reused:0}:
    {fetched:integer(object(row.runtime,'runtime').fetched,0,Number.MAX_SAFE_INTEGER,'fetched'),
      reused:integer(object(row.runtime,'runtime').reused,0,Number.MAX_SAFE_INTEGER,'reused')};
  return build(before,after,settings,seeds,[],selections,runtime.fetched,runtime.reused);
}

export function compareWithFull(report:CoarseReport,before:Surface,after:Surface):FullComparison {
  const full=changes(before,after,report.settings);
  const grid=report.grid;
  let refinedCells=0;
  let mismatchedCells=0;
  const resolved=new Set<number>();
  for(const block of report.refined.blocks) {
    for(const cell of block.cells) {
      const index=cell.row*grid.columns+cell.column;
      resolved.add(index);
      refinedCells++;
      const expected=full.cells[index];
      const same=expected!==undefined && expected.state===cell.state
        && expected.difference===cell.difference
        && (expected.bounds===null)===(cell.bounds===null)
        && (expected.bounds===null || (cell.bounds!==null
          && expected.bounds[0]===cell.bounds[0] && expected.bounds[1]===cell.bounds[1]));
      if(!same) {
        mismatchedCells++;
      }
    }
  }
  const unrefined=report.coarse.blocks.filter(block=>
    zoneStates.has(block.state)&&!resolved.has(block.row0*grid.columns+block.col0)).length;
  const fullyResolved=unrefined===0;
  // Only cells the view actually fetched at base resolution are compared.
  // Coarse quiet or unsupported blocks are not silently counted as evidence.
  const fullCounts=emptyCellCounts();
  for(const index of resolved) {
    fullCounts[full.cells[index].state]++;
  }
  const countsMatch=JSON.stringify(report.refined.counts)===JSON.stringify(fullCounts);
  const pick=(item:{type:string;first:number;cells:number;x:number;y:number;columns:number;rows:number}):AreaSignature=>
    ({type:item.type as ZoneType,first:item.first,cells:item.cells,x:item.x,y:item.y,
      columns:item.columns,rows:item.rows});
  const refinedAreas=report.areas.map(pick);
  const fullAreas=full.regions.map(pick);
  const areasMatch=fullyResolved && JSON.stringify(refinedAreas)===JSON.stringify(fullAreas);
  const matchesFull=fullyResolved
    ? mismatchedCells===0 && countsMatch && areasMatch : null;
  return {refinedCells,mismatchedCells,fullyResolved,unrefinedBlocks:unrefined,countsMatch,
    areasMatch,matchesFull,refinedAreas,fullAreas};
}
