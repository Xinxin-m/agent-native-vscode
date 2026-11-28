import {modelDisplay} from './modelDisplay';
// The server builds the list: Claude versions from each CLI profile's additionalModelOptionsCache
// and the tiers file named by config models_file, newest first per family;
// Codex from ~/.codex/models_cache.json. Nothing is hard-coded here.
// Aliases such as opus resolve to an exact version that is also listed, so each model is shown
// once: the selected id wins (a saved alias stays selected) and a 1M-context variant follows its base.
export function composerModels(provider:string,advertised:any[]=[],selected='',catalog:any[]=advertised){
 const out:any[]=[],first=new Map<string,number>();
 for(const model of advertised){
  if(!model.id){out.push(model);continue}
  const label=modelDisplay(model,catalog)+(/\[1m\]$/i.test(model.id)?' (1M context)':'');
  const at=first.get(label);
  if(at===undefined){first.set(label,out.length);out.push({...model,label});}
  else if(model.id===selected)out[at]={...model,label};
 }
 const rank=(m:any,i:number)=>m.id?2*(first.get(String(m.label).replace(/ \(1M context\)$/,''))??i)+(String(m.label).endsWith(' (1M context)')?1:0):2*i;
 return out.map((m,i)=>[rank(m,i),m] as const).sort((a,b)=>a[0]-b[0]).map(([,m])=>m);
}

export function selectedComposerModel(models:any[],id:string){
 const direct=models.find(model=>model.id===id);
 if(direct||!id)return direct;
 // Claude may advertise an alias while the transcript stores its resolved model ID or a context variant.
 const withoutContext=(value:string)=>value.replace(/\[1m\]$/i,'');
 const base=withoutContext(id);
 const hasLongContext=base!==id;
 const matches=models.filter(model=>model.resolved_model&&withoutContext(model.resolved_model)===base);
 return models.find(model=>withoutContext(model.id)===base)
  ??matches.find(model=>model.id&&(withoutContext(model.id)!==model.id)===hasLongContext)
  ??matches.find(model=>model.id)
  ??matches[0];
}
