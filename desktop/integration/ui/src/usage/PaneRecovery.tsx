import React from 'react';

// One failed render must not leave a blank pane: record it, rebuild the pane once, and otherwise offer Reload.
export class PaneRecovery extends React.Component<React.PropsWithChildren<{reload:(auto:boolean)=>Promise<unknown>}>,{failed:boolean}> {
 state={failed:false};
 static getDerivedStateFromError(){return {failed:true};}
 componentDidCatch(error:Error){
  const capture=(window as any).LibraryCapture?.instance;
  capture?.error(error);capture?.flush();
  void this.props.reload(true).catch(()=>{});
 }
 render(){
  if(!this.state.failed)return this.props.children;
  return <main className="native-error" role="alert">This pane hit an error. Your draft is saved.<button data-usage="pane-reload" onClick={()=>void this.props.reload(false).catch(()=>{})}>Reload</button></main>;
 }
}
