// The canvas in Node, for tests: the browser runtime of the canvas (adapters/canvas/server.js bundle()) in a VM with DOM
// stand-ins, and a mount() that puts a component of a board on it, with its live host. A project's tests use it too
// (DSM_PROJECT: the bundle and the components are the DSM's and the project's).
//
//   const { setup, emit, press } = require('<dsm>/tools/testkit/canvas-live.js');
//   const { mount } = setup();  const { m, step, send, click } = mount({ component: 'lfo', name: 'LFO', events: [] });
'use strict';
const assert = require('node:assert/strict'), vm = require('node:vm');
const { bundle } = require('../../adapters/canvas/server');
const components = require('../../index').components;
// DOM stand-ins for host controls. The engine, machine, scene, and SVG renderer are real.
class Node {
    constructor(){this.style={};this.dataset={};this.children=[];this.listeners=new Map();this.className='';}
    append(...kids){for(const k of kids)if(k instanceof Node)k.parent=this;this.children.push(...kids);} prepend(...kids){this.children.unshift(...kids);}
    replaceChildren(...kids){this.children=kids;} remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);} focus(){} scrollIntoView(){} removeAttribute(k){delete this[k];} setAttribute(k,v){this[k]=v;}
    addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);}
    removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
    querySelector(s){return this.children.find(n=>n instanceof Node&&n.className===s.slice(1))||null;}
    querySelectorAll(){return [];} getBoundingClientRect(){return {width:640,left:0,bottom:100};}
    matches(s){return s===':hover'&&!!this.hover;} contains(n){return n===this||this.children.some(c=>c instanceof Node&&c.contains(n));}
}
function setup(){
    const document={createElement:()=>new Node(),body:new Node()},window=new Node();window.matchMedia=()=>({matches:false});
    const ctx=vm.createContext({window,document,console,setTimeout,clearTimeout});Object.defineProperty(window,'DSM',{get:()=>ctx.DSM});vm.runInContext(bundle(),ctx);
    const D=ctx.DSM;D.components=components;
    const h=(tag,props,...kids)=>{const n=new Node();for(const [k,v] of Object.entries(props||{})){if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n[k]=v;}n.append(...kids.flat());return n;};
    function mount(device,{live=true}={}){
        const c=components[device.component],m={component:c,device,clock:0,inst:D.instance(c),walking:false};
        window.CanvasProfile.configure(D,m.inst,device);
        const send=(event,id)=>{const a=id?m.inst.child(id):m.inst;if(!a?.can(event))return false;if(id)m.inst.sendTo(id,event);else{m.inst.send(event);m.host?.after?.(event);}m.syncPopups?.();return true;};
        window.CanvasLive.attach(m,{scope:fn=>fn(),send,redraw:()=>{},h,speed:()=>1,active:()=>true});
        if(live)assert.equal(m.host.live,true,device.name+' must have a live host');
        m.svg=new Node();m.hostEl=new Node();m.anim={go:()=>{}};
        for(const item of m.inst.scene().items)m.els[item.part]=new Node();
        m.host.mount();
        const step=t=>{m.clock=t;m.host.tick?.(t);m.syncPopups?.();return m.sceneNow();};
        const click=text=>{const button=m.hostbar.children.find(n=>n.text===text);assert.ok(button,text);for(const fn of button.listeners.get('click')||[])fn();};
        return {m,step,send,click};
    }
    return {D,mount,window,document};
}
function emit(node,type,props={}){for(const fn of node.listeners.get(type)||[])fn({button:0,key:'',preventDefault(){},stopPropagation(){},target:node,...props});}
function press(m,window,path='hit'){const el=m.els[path];assert.ok(el,path);el.hover=true;emit(el,'pointerenter');emit(el,'pointerdown');emit(window,'pointerup');}
module.exports = { Node, setup, emit, press };
