'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (channel) => (arg) => ipcRenderer.invoke(channel, arg);

contextBridge.exposeInMainWorld('tapehead', {
  openDialog: call('media:open'),
  loadMedia: call('media:load'),
  makeProxy: call('media:proxy'),
  extractAudio: call('audio:extract'),
  pickExportPath: call('export:pickOutput'),
  exportBegin: call('export:begin'),
  exportAudioChunk: call('export:audioChunk'),
  exportStartVideo: call('export:startVideo'),
  exportReadFrame: call('export:readFrame'),
  exportWriteFrame: call('export:writeFrame'),
  exportFinish: call('export:finish'),
  exportCancel: call('export:cancel'),
  saveSnapshot: call('snapshot:save'),
  listPresets: call('presets:list'),
  savePreset: call('presets:save'),
  deletePreset: call('presets:delete'),
  importPreset: call('presets:import'),
  exportPreset: call('presets:export'),
  reveal: call('shell:reveal'),
  version: call('app:version'),
  shotConfig: call('shot:config'),
  shotWrite: call('shot:write'),
  shotDone: call('shot:done'),
  pathForFile: (file) => webUtils.getPathForFile(file),
});
