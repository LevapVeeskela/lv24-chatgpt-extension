const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {inspectConversation}=require('../out/ui/conversation');

class Element {
 constructor(tag,attrs={},children=[]){
  this.nodeType=1;this.tagName=tag.toUpperCase();this.attributes={...attrs};this.childNodes=children;this.children=children.filter(x=>x.nodeType===1);this.parentElement=null;this.value=attrs.value||'';
  for(const child of children)child.parentElement=this;
 }
 get textContent(){return this.childNodes.map(x=>x.textContent||'').join('');}
 get innerText(){return this.textContent;}
 getAttribute(k){return this.attributes[k]??null;}
 hasAttribute(k){return Object.hasOwn(this.attributes,k);}
 getClientRects(){return [{}];}
 matches(selector){
  return selector.split(',').some(raw=>{
   const s=raw.trim();
   if(s==='button')return this.tagName==='BUTTON';
   if(s==='svg')return this.tagName==='SVG';
   if(s==='script')return this.tagName==='SCRIPT';
   if(s==='style')return this.tagName==='STYLE';
   if(s==='noscript')return this.tagName==='NOSCRIPT';
   if(s==='[data-turn-key]')return this.hasAttribute('data-turn-key');
   if(s==='[data-content-search-unit-key]')return this.hasAttribute('data-content-search-unit-key');
   if(s==='[data-talvt-turn-state]')return this.hasAttribute('data-talvt-turn-state');
   if(s==='[data-d-streaming-reveal]')return this.hasAttribute('data-d-streaming-reveal');
   if(s==='[aria-hidden="true"]')return this.getAttribute('aria-hidden')==='true';
   if(s==='[role="menu"]')return this.getAttribute('role')==='menu';
   if(s==='[role="dialog"]')return this.getAttribute('role')==='dialog';
   if(s==='[role="alertdialog"]')return this.getAttribute('role')==='alertdialog';
   if(s==='[role="progressbar"]')return this.getAttribute('role')==='progressbar';
   if(s==='[aria-busy="true"]')return this.getAttribute('aria-busy')==='true';
   if(s==='.ProseMirror[contenteditable="true"]')return this.tagName==='DIV'&&this.className==='ProseMirror'&&this.getAttribute('contenteditable')==='true';
   if(s==='textarea')return this.tagName==='TEXTAREA';
   if(s==='input[type="text"]')return this.tagName==='INPUT'&&this.getAttribute('type')==='text';
   return false;
  });
 }
 get className(){return this.getAttribute('class')||'';}
 querySelectorAll(selector){
  const out=[];const visit=node=>{for(const child of node.children){if(child.matches(selector))out.push(child);visit(child);}};visit(this);return out;
 }
 querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
 cloneNode(deep=true){return new Element(this.tagName,this.attributes,deep?this.childNodes.map(x=>x.nodeType===3?new Text(x.textContent):x.cloneNode(true)):[]);}
 remove(){if(!this.parentElement)return;const p=this.parentElement;p.childNodes=p.childNodes.filter(x=>x!==this);p.children=p.children.filter(x=>x!==this);this.parentElement=null;}
}
class Text {constructor(text){this.nodeType=3;this.textContent=text;this.parentElement=null;}}

function capture({status='complete',draft='',stop=false}={}){
 const unit=(role,text)=>new Element('div',{'data-content-search-unit-key':'turn-1:'+role},[new Element('p',{},[new Text(text)])]);
 const turn=new Element('div',{'data-turn-key':'turn-1'},[
  new Element('div',{'data-talvt-turn-state':status}),unit('user','User question'),unit('assistant','Assistant answer')
 ]);
 const composer=new Element('div',{class:'ProseMirror',contenteditable:'true'},draft?[new Element('p',{},[new Text(draft)])]:[]);
 const root=new Element('main',{},[turn,composer,...(stop?[new Element('button',{'aria-label':'Stop generating'})]:[])]);
 const sandbox={document:{querySelectorAll:s=>root.querySelectorAll(s)},location:{href:'app://-/index.html'},getComputedStyle:()=>({visibility:'visible'}),Date};
 return vm.runInNewContext('('+inspectConversation.toString()+')()',sandbox);
}

test('captures visible user and assistant messages from completed turns',()=>{
 const result=capture();
 assert.equal(result.idle,true);
 assert.equal(result.streaming,false);
 assert.deepEqual(Array.from(result.turnKeys),['turn-1']);
 assert.deepEqual(Array.from(result.messages).map(m=>[m.role,m.text]),[['user','User question'],['assistant','Assistant answer']]);
});
test('does not import an active generation',()=>{
 const result=capture({status:'in_progress',stop:true});
 assert.equal(result.idle,false);
 assert.equal(result.streaming,true);
 assert.equal(result.messages.length,0);
});
test('waits while the user has an unsent composer draft',()=>{
 const result=capture({draft:'Still typing'});
 assert.equal(result.idle,false);
 assert.equal(result.messages.length,2);
});
