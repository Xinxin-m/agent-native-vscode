'use strict';
const {spawn} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {constants} = require('node:fs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const viewType = 'library.audio';
const selectors = require('./package.json').contributes.customEditors.find(editor => editor.viewType === viewType).selector;
const extensions = new Set(selectors.map(({filenamePattern}) => filenamePattern.slice(1)));
const browserTypes = new Map(Object.entries({
  '.aac':'audio/aac', '.flac':'audio/flac', '.m4a':'audio/mp4', '.m4b':'audio/mp4',
  '.mp3':'audio/mpeg', '.oga':'audio/ogg', '.ogg':'audio/ogg', '.opus':'audio/ogg; codecs=opus',
  '.wav':'audio/wav', '.wave':'audio/wav', '.weba':'audio/webm',
}));

function audioEditorFor(filename) {
  return extensions.has(path.extname(filename || '').toLowerCase()) ? viewType : undefined;
}

async function decodeAudio(source, destination, signal) {
  signal.throwIfAborted();
  const input = await fs.open(source, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await input.stat()).isFile()) throw Error('Select a regular audio file.');
    signal.throwIfAborted();
    const env = {...process.env, PATH:[process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(path.delimiter)};
    // A seekable descriptor keeps MP4/M4A metadata seeking available while preventing
    // playlists or other demuxers from opening referenced files or network resources.
    const args = ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'fd,pipe', '-fd', '3', '-i', 'fd:',
      '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'flac', '-compression_level', '0', '-n', destination];
    await new Promise((resolve, reject) => {
      const decoder = spawn('ffmpeg', args, {env, signal, killSignal:'SIGKILL', windowsHide:true, stdio:['ignore', 'ignore', 'ignore', input.fd]});
      let failure;
      decoder.once('error', error => { failure = error; });
      decoder.once('close', code => {
        if (failure?.code === 'ENOENT') return reject(Error('FFmpeg is required to play this audio format.'));
        if (failure) return reject(failure);
        if (code !== 0) return reject(Error('FFmpeg could not decode this audio file.'));
        resolve();
      });
    });
  } finally {
    await input.close();
  }
}

function renderPlayer({name, cspSource, nonce, src, mime}) {
  const escapedName = name.replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
  const boot = JSON.stringify({src, mime}).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src ${cspSource}; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}';">
<title>${escapedName}</title>
<style nonce="${nonce}">
body { color: var(--vscode-editor-foreground); background: var(--vscode-editor-background); font-family: var(--vscode-font-family); }
main { max-width: 38rem; margin: 3rem auto; padding: 0 0.75rem; }
h1 { font-size: 1.2rem; font-weight: 600; overflow-wrap: anywhere; }
audio { width: 100%; color-scheme: light dark; }
#status { color: var(--vscode-descriptionForeground); }
</style></head><body><main>
<h1>${escapedName}</h1><audio data-library-player controls preload="auto" aria-label="${escapedName}"></audio><p id="status" role="status"></p>
</main><script nonce="${nonce}">
const api = acquireVsCodeApi();
const audio = document.querySelector('audio');
const status = document.querySelector('#status');
const {src, mime} = ${boot};
const autoplay = !api.getState()?.opened;
api.setState({opened: true});
let fallback = false;
let playAttempted = false;
function load(url) { playAttempted = false; audio.src = url; }
audio.addEventListener('canplay', () => {
  if (!autoplay || !audio.paused || playAttempted) return;
  playAttempted = true;
  void audio.play().catch(error => {
    if (error.name !== 'NotAllowedError') return;
    status.textContent = 'Press Play to listen.';
    api.postMessage({type:'libraryAudioAutoplay'});
  });
});
function prepare() {
  if (fallback) return;
  fallback = true;
  status.textContent = 'Preparing audio…';
  api.postMessage({type:'prepareAudio'});
}
audio.addEventListener('error', () => {
  if (!fallback) prepare();
  else if (audio.src && audio.src !== src) status.textContent = 'The audio player could not open this file.';
});
audio.addEventListener('playing', () => { status.textContent = ''; });
window.addEventListener('message', ({data}) => {
  if (data?.type === 'audioReady') { status.textContent = ''; load(data.url); }
  if (data?.type === 'audioError') status.textContent = data.message;
});
if (src && audio.canPlayType(mime)) load(src);
else prepare();
</script></body></html>`;
}

function register(vscode, context) {
  const provider = {
    async openCustomDocument(uri) { return {uri, dispose(){}}; },
    async resolveCustomEditor({uri}, panel) {
      const isLocal = uri.scheme === 'file';
      const mime = browserTypes.get(path.extname(uri.path).toLowerCase());
      const parent = vscode.Uri.joinPath(uri, '..').with({query:'', fragment:''});
      const webview = panel.webview;
      const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'library-audio-'));
      // Register both roots before loading HTML. Changing webview options reloads the iframe.
      const roots = mime ? [parent, vscode.Uri.file(folder)] : [vscode.Uri.file(folder)];
      const abort = new AbortController();
      let work;
      async function prepare() {
        abort.signal.throwIfAborted();
        let input = uri.fsPath;
        if (!isLocal) {
          const stat = await vscode.workspace.fs.stat(uri);
          if (stat.size > 64 * 1024 * 1024) throw Error('This remote audio file exceeds the 64 MB conversion limit.');
          input = path.join(folder, 'source');
          abort.signal.throwIfAborted();
          await fs.writeFile(input, await vscode.workspace.fs.readFile(uri), {signal:abort.signal});
        }
        const preview = path.join(folder, 'preview.flac');
        await decodeAudio(input, preview, abort.signal);
        abort.signal.throwIfAborted();
        return {type:'audioReady', url:webview.asWebviewUri(vscode.Uri.file(preview)).toString()};
      }
      const receive = webview.onDidReceiveMessage(message => {
        if (message?.type !== 'prepareAudio' || abort.signal.aborted) return;
        work ??= prepare().catch(async error => {
          await fs.rm(folder, {recursive:true, force:true}).catch(() => {});
          return {type:'audioError', message:error.message};
        });
        void work.then(result => {
          if (!abort.signal.aborted) return webview.postMessage(result);
        }).catch(() => {});
      });
      panel.onDidDispose(() => {
        receive.dispose();
        abort.abort();
        void Promise.resolve(work).finally(() => fs.rm(folder, {recursive:true, force:true})).catch(() => {});
      });
      webview.options = {enableScripts:true, localResourceRoots:roots};
      webview.html = renderPlayer({name:path.posix.basename(uri.path), cspSource:webview.cspSource,
        nonce:randomBytes(24).toString('base64'), mime, src:mime ? webview.asWebviewUri(uri).toString() : undefined});
    },
  };
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider,
    {supportsMultipleEditorsPerDocument:false, webviewOptions:{retainContextWhenHidden:true}}));
  context.subscriptions.push(vscode.commands.registerCommand('library.openAudioFile', async () => {
    const selection = await vscode.window.showOpenDialog({title:'Open Audio File', canSelectMany:false});
    if (selection?.[0]) await vscode.commands.executeCommand('vscode.openWith', selection[0], viewType);
  }));
}

module.exports = {audioEditorFor, decodeAudio, register, renderPlayer};
