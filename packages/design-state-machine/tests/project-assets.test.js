const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const assets=require('../adapters/canvas/project-assets');
test('preview assets serve the registered model and reject traversal, scripts and symlinks',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsm-preview-assets-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.mkdirSync(path.join(root,'.dsm'));fs.mkdirSync(path.join(root,'public'));
 fs.writeFileSync(path.join(root,'.dsm/project.json'),JSON.stringify({assets:'public'}));
 fs.writeFileSync(path.join(root,'public/radio.glb'),'glTF');
 fs.writeFileSync(path.join(root,'public/code.js'),'alert(1)');
 fs.writeFileSync(path.join(root,'secret.glb'),'secret');
 fs.symlinkSync(path.join(root,'secret.glb'),path.join(root,'public/escape.glb'));
 assert.equal(assets.read(root,'radio.glb').type,'model/gltf-binary');
 assert.equal(assets.read(root,'radio.glb').data.toString(),'glTF');
 for(const bad of ['../secret.glb','escape.glb','code.js'])assert.throws(()=>assets.read(root,bad));
 fs.writeFileSync(path.join(root,'.dsm/project.json'),JSON.stringify({assets:'../'}));
 assert.throws(()=>assets.read(root,'anything.glb'),/escapes/);
});
