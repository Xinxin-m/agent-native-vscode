export const NEWEST=12;
const FIRST_TEXT=12_000;
/** How many of the newest turns to draw first: at most NEWEST, fewer when they are long, so the first paint stays short. */
export function firstBatch(turns:{text?:string}[]){
 let count=0,size=0;
 while(count<NEWEST&&count<turns.length&&(count===0||size<FIRST_TEXT))size+=turns[turns.length-1-count++].text?.length||0;
 return Math.max(1,count);
}
// Index of the first turn to render when only the newest `count` are shown.
export function firstRendered(total:number,count:number,all:boolean){return all?0:Math.max(0,total-count);}
