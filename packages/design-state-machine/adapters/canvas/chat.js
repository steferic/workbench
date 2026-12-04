'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawn,execFile}=require('node:child_process');
const {selectionContext}=require('./context');
const Source=require('./source-changes');
const {WORKFLOW}=require('./tools');
const TOOLKIT=path.resolve(__dirname,'../..');
function probe(bin,args){return new Promise(resolve=>execFile(bin,args,{timeout:10000,maxBuffer:100000},(error,stdout,stderr)=>resolve({ok:!error,text:stdout+stderr})));}
function invocation(provider,url,mode='canvas'){
    if(!['canvas','code'].includes(mode))throw new Error('Choose Canvas edits or Code + canvas');
    const coding=mode==='code';
    const entry=path.join(__dirname,'mcp.js');
    if(provider==='codex')return {bin:'codex',args:['exec','--json','--ephemeral','--ignore-user-config','--sandbox',coding?'workspace-write':'read-only',...(coding?['--add-dir',TOOLKIT]:[]),'--skip-git-repo-check',
        '-c','approval_policy="never"','-c','features.shell_tool='+coding,
        '-c','mcp_servers.dsm_canvas.command='+JSON.stringify(process.execPath),
        '-c','mcp_servers.dsm_canvas.args='+JSON.stringify([entry,'--url',url]),'-c','mcp_servers.dsm_canvas.required=true','-c','mcp_servers.dsm_canvas.default_tools_approval_mode="approve"','-']};
    if(provider==='claude')return {bin:'claude',args:['-p','--verbose','--output-format','stream-json','--no-session-persistence','--tools',coding?'Read,Edit,Write,Glob,Grep,Bash':'','--strict-mcp-config','--permission-mode',coding?'acceptEdits':'dontAsk','--permission-prompts','none',...(coding?['--add-dir',TOOLKIT]:[]),'--allowedTools',coding?'Read,Edit,Write,Glob,Grep,Bash,mcp__dsm_canvas__*':'mcp__dsm_canvas__*','--mcp-config',JSON.stringify({mcpServers:{dsm_canvas:{command:process.execPath,args:[entry,'--url',url]}}})]};
    throw new Error('Choose Codex or Claude');
}
function readEvent(provider,event){
    if(provider==='codex'){
        if(event.type==='item.completed'&&event.item?.type==='agent_message')return {text:event.item.text};
        if(event.item?.type==='command_execution')return {activity:'Command · '+(event.item.command||'')+' · '+(event.item.status||'running')};
        if(event.item?.type==='file_change')return {activity:'Files · '+(event.item.changes||[]).map(c=>c.path).join(', ')+' · '+(event.item.status||'running')};
        if(event.item?.type==='mcp_tool_call')return {activity:event.item.tool+' · '+(event.item.status||'running')};
        if(event.type==='error'||event.type==='turn.failed')return {error:event.message||event.error?.message||'Agent failed'};
    }else{
        if(event.type==='assistant')return {text:(event.message?.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n'),activity:(event.message?.content||[]).filter(c=>c.type==='tool_use').map(c=>c.name).join(', ')};
        if(event.type==='result')return event.is_error?{error:(event.errors||[event.result||'Agent failed']).join('\n')}:{result:event.result};
    }
    return {};
}
class Chat {
    constructor(store,url,{afterCode=()=>({})}={}){
        this.afterCode=afterCode;
        this.store=store;this.url=url;this.file=path.join(store.root,'.dsm/chat.json');this.providers=[];this.job=null;
        try{this.messages=JSON.parse(fs.readFileSync(this.file,'utf8')).messages||[];}catch{this.messages=[];}
        for(const m of this.messages)if(m.status==='running'){m.status='interrupted';m.text+='\nServer stopped before the agent finished.';}
    }
    async discover(){
        this.providers=await Promise.all(['codex','claude'].map(async id=>{
            const version=await probe(id,['--version']);if(!version.ok)return {id,available:false,authenticated:false};
            const auth=await probe(id,id==='codex'?['login','status']:['auth','status']);
            let authenticated=auth.ok;if(id==='claude'){try{authenticated=JSON.parse(auth.text).loggedIn===true;}catch{authenticated=false;}}
            return {id,available:true,authenticated,version:version.text.trim()};
        }));return this.snapshot();
    }
    snapshot(){return {providers:this.providers,messages:this.messages,running:!!this.job};}
    save(){fs.writeFileSync(this.file+'.tmp',JSON.stringify({messages:this.messages},null,2));fs.renameSync(this.file+'.tmp',this.file);}
    send(provider,message,mode='code'){
        if(this.job)throw new Error('Wait for the current reply or stop it first.');
        if(typeof message!=='string'||!message.trim()||message.length>12000)throw new Error('Enter a message of 1–12000 characters.');
        const spec=invocation(provider,this.url(),mode);
        const roots=mode==='code'?[...new Set([this.store.root,TOOLKIT])]:[];
        const baseline=new Map(roots.map(root=>[root,Source.snapshot(root)]));
        const context=selectionContext(this.store),startRevision=this.store.state.document.revision;
        const history=this.messages.slice(-12).map(m=>({role:m.role,provider:m.provider,mode:m.mode,text:m.text,selection:m.context?.targets.map(t=>({boardId:t.board.id,part:t.partPath}))}));
        const user={id:Date.now()+'-user',role:'user',text:message,provider,mode,context};
        const reply={id:Date.now()+'-assistant',role:'assistant',text:'',provider,mode,status:'running',activity:[]};
        this.messages.push(user,reply);this.save();
        const capabilities=mode==='code'
            ? `You can read and edit source files and run shell commands and tests in the project ${this.store.root} and the shared DSM toolkit ${TOOLKIT}. This is Code + canvas mode: do not say you are restricted to MCP or read-only. Use canvas MCP for tokens, recipes, board edits and component look changes when it supports the requested change. For algorithms, engines, UI, generators or other implementation work, inspect and edit the actual source code. Follow AGENTS.md and project instructions. Preserve the user's existing uncommitted edits. Run appropriate checks. Build only when needed to verify the requested change; do not install in Ableton, deploy, publish, commit or push unless the user requests it. Direct source edits are not part of canvas Undo. Do not edit .dsm/canvas.json or .dsm/chat.json directly. The server will reload saved design data after your turn. If editing server code requires a restart, report that. Stay within the two supplied project roots.`
            : 'Use ONLY the dsm_canvas MCP tools to read and edit this project. All writes must go through these tools so previews, validation and undo stay synchronized. Do not use shell commands or direct file edits. Do not build, install or publish.';
        const prompt=`You are the local design-canvas coding agent. CURRENT MODE: ${mode}. ${capabilities} Previous messages may have used a different mode; the current mode determines your capabilities. Use shared design tokens; preserve component state machines. The selection includes reference images with names, notes and source links: the references of the selected definitions (targets[].references) and the references of the whole project (projectReferences). Use get_reference_image to view relevant references before interpreting their visual design; filenames and notes alone do not show the image. The following selection is captured for THIS request; a later UI selection must not retarget it. Read current revision before MCP writes and retry conflicts only after re-reading. Explain the change and its scope truthfully, with checks and any limitations. Validate components after look edits.\n${WORKFLOW}\nSELECTION:\n${JSON.stringify(context)}\nRECENT CONVERSATION:\n${JSON.stringify(history)}\nUSER REQUEST:\n${message}`;
        const env={...process.env};for(const key of ['CODEX_THREAD_ID','CODEX_SESSION_ID','WORKBENCH_SESSION','WORKBENCH_PROCESS_OWNER','WORKBENCH_CONTROL_SOCK','CLAUDECODE'])delete env[key];
        const child=spawn(spec.bin,spec.args,{cwd:this.store.root,env,stdio:['pipe','pipe','pipe'],detached:process.platform!=='win32'});
        const job=this.job={child,reply,cancelled:false};let buffer='',stderr='',finished=false;
        const finish=(error)=>{
            if(finished)return;finished=true;clearTimeout(job.timer);clearTimeout(job.killTimer);
            reply.status=job.cancelled?'stopped':error?'error':'complete';if(error)reply.text+=(reply.text?'\n\n':'')+error;
            if(!reply.text)reply.text=job.cancelled?'Stopped.':'Agent finished without a text reply.';
            if(mode==='code'){
                try{reply.changes=roots.flatMap(root=>Source.changes(baseline.get(root),Source.snapshot(root)).map(c=>({...c,root})));reply.refresh=this.afterCode(reply.changes);}
                catch(e){reply.refresh={error:e.message,restartRequired:true};}
            }
            reply.startRevision=startRevision;reply.endRevision=this.store.state.document.revision;this.job=null;this.save();
        };
        child.stdout.on('data',chunk=>{buffer+=chunk; if(buffer.length>2000000){this.stop();finish('Agent output exceeded the limit.');return;}let i;while((i=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,i);buffer=buffer.slice(i+1);try{const update=readEvent(provider,JSON.parse(line));if(update.text)reply.text+=(reply.text?'\n\n':'')+update.text;if(update.result&&!reply.text)reply.text=update.result;if(update.activity){reply.activity.push(update.activity);reply.activity=reply.activity.slice(-20);}if(update.error)job.error=update.error;}catch{}}});
        child.stderr.on('data',chunk=>stderr=(stderr+chunk).slice(-6000));child.stdin.on('error',()=>{});
        child.on('error',e=>finish(e.message));child.on('close',code=>finish(job.error||(code&&!job.cancelled?stderr||'Agent exited with code '+code:null)));
        job.timer=setTimeout(()=>{job.error='Agent timed out after 10 minutes.';this.stop();},600000);
        child.stdin.end(prompt);return this.snapshot();
    }
    stop(){const job=this.job;if(!job)return;job.cancelled=true;const kill=signal=>{try{process.kill(process.platform==='win32'?job.child.pid:-job.child.pid,signal);}catch{}};kill('SIGTERM');job.killTimer=setTimeout(()=>kill('SIGKILL'),2000);}
    close(){this.stop();}
}
module.exports={Chat,invocation,readEvent};
