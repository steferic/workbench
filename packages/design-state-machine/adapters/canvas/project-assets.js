'use strict';
const fs = require('node:fs');
const path = require('node:path');
const types = {'.glb':'model/gltf-binary','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.woff2':'font/woff2'};
// Preview hosts can read only the project's explicitly configured asset folder.
function read(root, relative) {
 const manifestFile=path.join(root,'.dsm/project.json');
 const configured=JSON.parse(fs.readFileSync(manifestFile,'utf8')).assets;
 if(typeof configured!=='string'||path.isAbsolute(configured))throw Error('No project asset directory');
 const project=fs.realpathSync(root),base=fs.realpathSync(path.resolve(root,configured));
 if(!base.startsWith(project+path.sep))throw Error('Asset directory escapes project');
 const candidate=path.resolve(base,relative);
 if(!candidate.startsWith(base+path.sep))throw Error('Asset path escapes directory');
 const file=fs.realpathSync(candidate);
 if(!file.startsWith(base+path.sep))throw Error('Asset symlink escapes directory');
 const type=types[path.extname(file).toLowerCase()];
 if(!type||!fs.statSync(file).isFile())throw Error('Unsupported preview asset');
 return {data:fs.readFileSync(file),type};
}
module.exports={read};
