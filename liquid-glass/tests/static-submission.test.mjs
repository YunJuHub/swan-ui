import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { transformWithOxc } from 'vite'
import * as project from '../src/site/space/lab-project.ts'
import { words } from '../src/site/space/words.ts'
import { labWords } from '../src/site/space/lab-words.ts'
import { writing } from '../src/site/space/writing.ts'

// Render a single component with inert children, following creator-editor.test.mjs.
async function component(file,entry,extra={}){
  const path=new URL('../src/site/space/'+file,import.meta.url)
  const {code}=await transformWithOxc(readFileSync(path,'utf8'),file,{jsx:{runtime:'automatic'}})
  const jsx=(type,props)=>({type,props})
  const scope={
    ...project,words,writing,labWords,_jsx:jsx,_jsxs:jsx,_Fragment:'fragment',
    useState:init=>[typeof init==='function'?init():init,()=>{}],
    useRef:current=>({current}),useMemo:fn=>fn(),memo:fn=>fn,useCallback:fn=>fn,
    useEffect:()=>{},useLayoutEffect:()=>{},...extra,
  }
  const source=code.replace(/^import .*;$/gm,line=>{
    for(const name of line.match(/\{(.*)\}/)?.[1].split(',')??[]){
      const key=name.trim().split(' as ').at(-1)
      if(!(key in scope))scope[key]=key
    }
    return ''
  }).replace(/^export /gm,'')
  return runInNewContext(source+'\n'+entry,scope)
}
function elements(node){
  if(Array.isArray(node))return node.flatMap(elements)
  return node?.props?[node,...elements(node.props.children)]:[]
}

test('static mode keeps the HTML sample and link option without project actions or generation',async()=>{
  const settings=await component('editor.tsx','EditorSettings',{formats:['html','code','link'],origins:['original']})
  const form=await component('editor.tsx','FormEditor',{
    useLabDraft:()=>({}),useTheme:()=>['light'],useData:()=>({}),useLabFullscreen:()=>({}),copyFor:()=>({}),
  })
  const lab=await component('lab-editor.tsx','LabEditor')
  for(const staticOnly of [true,false,undefined]){
    const props={locale:'en',format:'html',origin:'original',staticOnly}
    const formats=elements(settings(props)).filter(n=>n.type==='SegmentedControlItem').map(n=>n.props.value)
    assert.deepEqual(formats,staticOnly?['original','html','link']:['original','html','code','link'])
    const view=elements(form({locale:'en',access:{staticOnly}}))
    assert.equal(view.some(n=>n.type==='LabGeneration'),!staticOnly)
    const editor=view.find(n=>n.type==='LabEditor')
    assert.equal(editor.props.staticOnly,!!staticOnly)
    const updates=[]
    const panel=lab({...editor.props,error:'error',update:(...args)=>updates.push(args)})
    const nodes=elements(panel)
    assert.equal(nodes.some(n=>n.props['data-project']===''),!staticOnly)
    assert.equal(nodes.some(n=>n.props.className==='wl-sample'),!staticOnly)
    assert.equal(nodes.some(n=>n.props.className==='we-add bg-surface'),!staticOnly)
    if(staticOnly){
      panel.props.onDrop({preventDefault(){},dataTransfer:{files:[{name:'main.js',size:1}]}})
      nodes.find(n=>n.props.className==='we-add').props.onClick()
      assert.deepEqual(updates,[[editor.props.sample]])
    }
  }
})

test('saving a static draft leaves an interactive session draft recoverable',async()=>{
  const key='swan:studio:alice:work:one'
  const fields={origin:'original',kind:'component',license:'reference',ai:false,title:'',credit:'',author:'',description:'',tags:'',category:'other',source:'',changes:''}
  const original=JSON.stringify({form:{...fields,format:'code',code:'original'},amount:'',version:1})
  const storage=new Map([[key,original]])
  const draft=await component('lab-draft.ts','useLabDraft',{
    formats:['html','link','code'],kinds:['component'],licenses:['reference'],origins:['original'],
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
  })
  const current={form:{...fields,format:'html',code:'<p>new</p>'},amount:'',version:1}
  const open=limited=>draft('alice','work:one',current,true,false,limited)
  const first=open(true)
  assert.ok(first.protectedDraft)
  assert.equal(first.recovery,undefined)
  first.saved('one',false,2)
  const next=open(true)
  assert.equal(next.recovery.form.code,current.form.code)
  next.saved('one',true,3)
  assert.equal(storage.get(key),original)
  assert.equal(open(false).recovery.form.code,'original')
})

test('interactive revisions and packed projects are excluded with five localized explanations',()=>{
  assert.equal(project.isStaticSource({format:'code',code:''}),false)
  assert.equal(project.isStaticSource({format:'html',code:'{"swanStudio":1}'}),false)
  assert.equal(project.isStaticSource({format:'html',code:'<button>OK</button>'}),true)
  assert.equal(project.isStaticSource({format:'link'}),true)
  for(const key of ['staticOnly','staticBlocked','staticCache','staticFailed']){
    const labels=['zh','en','ko','ja','tr'].map(locale=>writing(locale)[key])
    assert.ok(labels.every(label=>label?.trim()))
    assert.equal(new Set(labels).size,5)
  }
})
