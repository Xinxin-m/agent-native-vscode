import {startCapture} from '../usage/start';

// The host's boot script lets this file and the map's bridge.js share one VS Code API.
declare const acquireVsCodeApi:any;
const host=acquireVsCodeApi();
startCapture(events=>host.postMessage({type:'ui-events',events}),'project-map');
