'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {test} = require('node:test');
const {audioEditorFor, decodeAudio, renderPlayer} = require('../audio.cjs');
const {revealFileTab} = require('../file-tab.cjs');

test('audio editor is the default for classic and newer audio file types', () => {
  const editor = require('../package.json').contributes.customEditors.find(item => item.viewType === 'library.audio');
  assert.equal(editor.priority, 'default');
  for (const extension of ['mp3', 'wav', 'flac', 'm4a', 'aiff', 'opus', 'ogg', 'wma', 'ape', 'caf', 'dsf']) {
    assert.ok(editor.selector.some(item => item.filenamePattern.includes(extension)));
    assert.equal(audioEditorFor(`/some folder/FILE.${extension.toUpperCase()}`), 'library.audio');
  }
  assert.equal(audioEditorFor('/some folder/file.md'), undefined);
  assert.equal(audioEditorFor('/some folder/go.mod'), undefined);
  assert.equal(audioEditorFor('/some folder/video.mp4'), undefined);
});

test('an existing binary tab opens as audio in its existing pane', async () => {
  const uri = {scheme:'file', path:'/example.m4a', toString:() => 'file:///example.m4a'};
  const group = {viewColumn:2, tabs:[{input:{uri}}]};
  const calls = [];
  const vscode = {window:{tabGroups:{activeTabGroup:group, all:[group]}}, commands:{executeCommand:(...args) => calls.push(args)}};
  assert.equal(await revealFileTab(vscode, uri, null), true);
  assert.deepEqual(calls, [['vscode.openWith', uri, 'library.audio', {viewColumn:2, preserveFocus:false}]]);
});

test('the audio preview limits resources and escapes its filename', () => {
  const html = renderPlayer({name:'sound <script>.m4a', cspSource:'https://test.invalid', nonce:'test'});
  assert.match(html, /<audio[^>]+controls/);
  assert.match(html, /media-src https:\/\/test.invalid/);
  assert.match(html, /sound &lt;script&gt;\.m4a/);
  assert.doesNotMatch(html, /sound <script>/);
});

test('fallback decodes a seekable Apple Lossless file to FLAC and rejects invalid inputs', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'library-audio-test-'));
  t.after(() => fs.rm(dir, {recursive:true, force:true}));
  const original = path.join(dir, 'sound #1.m4a');
  const target = path.join(dir, 'preview.flac');
  const args = ['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=440:duration=0.5','-c:a','alac',original];
  try { execFileSync('ffmpeg', args); }
  catch (error) { if (error.code === 'ENOENT') return t.skip('FFmpeg is unavailable'); throw error; }
  await decodeAudio(original, target, new AbortController().signal);
  assert.equal((await fs.readFile(target)).subarray(0,4).toString(), 'fLaC');
  await assert.rejects(decodeAudio(path.join(dir, 'missing'), target, new AbortController().signal), {code:'ENOENT'});
  const invalid = path.join(dir, 'invalid.m4a');
  await fs.writeFile(invalid, 'this is not audio');
  await assert.rejects(decodeAudio(invalid, path.join(dir, 'bad.flac'), new AbortController().signal), /could not decode/i);
});
