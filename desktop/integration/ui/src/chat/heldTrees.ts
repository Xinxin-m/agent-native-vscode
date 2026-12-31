// The last agent tree read for each chat, so opening the tree paints at once while a newer one loads.
const trees=new Map<string,any>();
export const heldTree=(key:string)=>trees.get(key)??null;
export function rememberTree(key:string,tree:any){
 trees.delete(key);
 if(!tree?.nodes?.length||tree.error)return;
 trees.set(key,tree);
 if(trees.size>20)trees.delete(trees.keys().next().value!);
}
