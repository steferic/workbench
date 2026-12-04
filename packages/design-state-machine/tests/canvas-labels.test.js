'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../adapters/canvas/composer.js'),'utf8');
class Element {
 constructor(tag,attrs={}){this.tag=tag;this.attrs={};this.children=[];this.dataset={};this.hidden=false;this.classes=new Set();this.classList={toggle:(k,on)=>on?this.classes.add(k):this.classes.delete(k),contains:k=>this.classes.has(k)};for(const [k,v]of Object.entries(attrs))this.setAttribute(k,v);}
 setAttribute(k,v){this.attrs[k]=v;if(k==='class')this.classes=new Set(v.split(' '));}
 append(...nodes){for(const n of nodes){this.children.push(n);n.parent=this;}}
 replaceChildren(...nodes){this.children=[];this.append(...nodes);}
 querySelector(s){for(const child of this.children){if(child.classes.has(s.slice(1)))return child;const found=child.querySelector(s);if(found)return found;}return null;}
 remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
}
function fixture(storage=new Map()){
 const nodes=new Map(),get=id=>{if(!nodes.has(id))nodes.set(id,new Element('div'));return nodes.get(id);};
 const board=new Element('div');board.dataset.id='page';get('world').append(board);
 const checkbox=new Element('input');
 const localStorage=storage instanceof Map?{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}:storage;
 const context=vm.createContext({localStorage,activePage:'pages',state:{document:{boards:[{id:'page',kind:'component',component:'page'}],selectionPart:null},componentEdits:{}},baseComponents:{page:{category:'page'}},$:get,el:(tag,attrs)=>new Element(tag,attrs),document:{querySelectorAll:()=>[checkbox]},setupDesignInspector:()=>{},report:{nodes:[{id:'title',path:'title',type:'bespoke',label:'Page only',editable:true,geometry:[0,0,100,20],layout:{},children:[]}]}});
 vm.runInContext(source,context);vm.runInContext('compositionFor=()=>report;positionComposerOverlays=()=>{};setupComposer();renderComposerOverlays();',context);
 return {context,board,checkbox,storage,toggle:get('toggle-labels'),tag:()=>board.querySelector('.composer-tag')};
}
test('page labels start hidden while layout editing remains enabled',()=>{
 const f=fixture();assert.equal(f.tag().hidden,true);assert.equal(f.board.querySelector('.composer-overlay').classList.contains('editing'),true);assert.equal(f.toggle.hidden,false);assert.equal(f.toggle.attrs['aria-pressed'],'false');
});
test('toolbar toggles labels independently of edit mode, syncs the inspector, and remembers the choice',()=>{
 const f=fixture();f.toggle.onclick();assert.equal(f.tag().hidden,false);assert.equal(f.toggle.attrs['aria-pressed'],'true');assert.equal(f.checkbox.checked,true);
 const reload=fixture(f.storage);assert.equal(reload.tag().hidden,false);
 f.toggle.onclick();assert.equal(f.tag().hidden,true);assert.equal(f.checkbox.checked,false);assert.equal(fixture(f.storage).tag().hidden,true);
});
test('label preference works when browser storage is blocked',()=>{
 const f=fixture({getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}});assert.equal(f.tag().hidden,true);assert.doesNotThrow(()=>f.toggle.onclick());assert.equal(f.tag().hidden,false);
});
test('the page-label control stays out of other canvas collections',()=>{
 const f=fixture();vm.runInContext("activePage='components';renderComposerOverlays()",f.context);assert.equal(f.toggle.hidden,true);
});
