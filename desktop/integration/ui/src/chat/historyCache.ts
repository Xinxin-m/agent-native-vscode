// A short-lived in-memory copy lets a reopened chat paint before revalidation finishes.
const history=new Map<string,any>();
export function cachedHistory(key:string){return history.get(key);}
export function rememberHistory(key:string,value:any){
 history.delete(key);
 if(value?.turns?.length<=300&&JSON.stringify(value).length<=500_000){
  history.set(key,value);
  if(history.size>8)history.delete(history.keys().next().value!);
 }
}
