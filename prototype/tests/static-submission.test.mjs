import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createCanvas } from '@napi-rs/canvas'
import { createSwanServer } from '../server.mjs'
import { termsVersion } from '../src/community-store.mjs'
import { compileStats } from '../src/compile-service.mjs'
import { openOperations } from '../src/operations.mjs'

const studio='/api/studio',review='/api/admin/review'
const html={title:'测试按钮',credit:'测试作者',description:'静态按钮',rights:true,
  format:'html',code:'<style>button{color:red}</style><button>Example</button>'}
const project={...html,format:'code',code:'export default function App(){return <b>Example</b>}'}
const cover=createCanvas(160,100).toDataURL('image/png')

async function fixture(t,mode){
  const dir=await mkdtemp(join(tmpdir(),'swan-static-submission-'))
  const database=join(dir,'accounts.db'),opsFile=join(dir,'ops.db')
  let server,origin
  async function stop(){
    if(server?.listening)await new Promise(resolve=>server.close(resolve))
  }
  t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true,maxRetries:3})})
  async function start(mode,environment='test'){
    await stop()
    const {SWAN_SUBMISSION_MODE,SWAN_GENERATION,NODE_ENV}=process.env
    try{
      if(mode)process.env.SWAN_SUBMISSION_MODE=mode
      else delete process.env.SWAN_SUBMISSION_MODE
      process.env.SWAN_GENERATION='mock'
      process.env.NODE_ENV=environment
      server=createSwanServer({database,opsFile,site:join(dir,'site'),dist:join(dir,'dist'),
        libraryFile:':memory:',motionFile:':memory:',publicOrigin:'',webSources:'',publicSources:''})
    }finally{
      for(const [key,value] of Object.entries({SWAN_SUBMISSION_MODE,SWAN_GENERATION,NODE_ENV})){
        if(value===undefined)delete process.env[key]
        else process.env[key]=value
      }
    }
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    origin='http://127.0.0.1:'+server.address().port
  }
  await start(mode)
  function client(){
    let cookie='',id=''
    return async(path,body,status=200)=>{
      const method=!body?'GET':path===review?'PATCH':'POST'
      const res=await fetch(origin+path,{method,headers:{origin,cookie,'x-swan-account':id,
        'content-type':'application/json'},body:JSON.stringify(body)})
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0]
      const data=res.headers.get('content-type')?.startsWith('application/json')?await res.json():await res.text()
      assert.equal(res.status,status,method+' '+path+' '+(data.error||''))
      if(data.user?.id)id=data.user.id
      return data
    }
  }
  const owner=client(),author=client()
  const auth={name:'测试管理员',password:randomUUID(),consent:termsVersion}
  const {user}=await owner('/api/register',auth)
  const db=new DatabaseSync(database)
  try{openOperations({db,file:opsFile}).bootstrap(user.id)}finally{db.close()}
  await owner('/api/login',auth)
  await author('/api/register',{...auth,name:'测试作者',password:randomUUID()})
  return {owner,author,guest:client(),start}
}

test('生产环境未配置投稿模式时只允许静态内容，完整模式必须显式启用',async t=>{
  const {author,start}=await fixture(t)
  await start(undefined,'production')
  assert.equal((await author('/api/desk')).access.staticOnly,true)
  await author(studio,{action:'save',work:project},403)
  await start('full','production')
  assert.equal(Object.hasOwn((await author('/api/desk')).access,'staticOnly'),false)
})

test('静态模式允许安全 HTML 和链接投稿、审核和公开展示',async t=>{
  const {owner,author,guest}=await fixture(t,'static')
  assert.equal((await author('/api/desk')).access.staticOnly,true)
  const before=compileStats().studio.requests
  const unsafe={...html,code:'<button onclick="run()">Example</button>'}
  for(const action of ['save','submit'])await author(studio,{action,work:unsafe},400)
  await author(studio+'/preview',unsafe,400)
  assert.match((await author(studio+'/preview',html)).preview,/Example/)
  const draft=await author(studio,{action:'save',work:html})
  const pending=await author(studio,{...draft,action:'submit',work:html})
  assert.match((await owner(review+'?item='+pending.id)).preview,/Example/)
  await owner(review,{...pending,action:'approve'})
  assert.match(await guest('/api/showcase/'+pending.id+'/preview'),/default-src 'none'/)
  const link={...html,format:'link',source:'https://example.org/showcase'}
  const item=await author(studio,{action:'submit',work:link,cover})
  await owner(review,{...item,action:'approve'})
  const published=await guest('/api/community?item='+item.id)
  assert.equal(published.source,link.source)
  assert.equal(published.code,'')
  assert.equal(compileStats().studio.requests,before)
})

test('切换为静态模式后禁止代码投稿、审批、生成和编译，旧稿可撤回或下架',async t=>{
  const {author,owner,guest,start}=await fixture(t)
  assert.equal(Object.hasOwn((await author('/api/desk')).access,'staticOnly'),false)
  assert.equal((await author('/api/generation')).enabled,true)
  const draft=await author(studio,{action:'save',work:project})
  const pending=await author(studio,{action:'submit',work:project,cover})
  const live=await author(studio,{action:'submit',work:project,cover})
  await owner(review,{...live,action:'approve'})

  await start('static')
  const before=compileStats().studio.requests
  assert.equal((await author('/api/desk')).access.staticOnly,true)
  assert.deepEqual(await author('/api/generation'),{enabled:false})
  await author('/api/generation',{action:'start'},404)
  await author('/api/generation?sources=1',undefined,404)
  for(const action of ['save','submit']){
    await author(studio,{action,work:project,cover},403)
    await author(studio,{...draft,action,work:project,cover},403)
  }
  assert.equal((await author(studio+'?item='+draft.id)).version,draft.version)
  await author(studio+'/preview',project,403)
  await owner(review,{...pending,action:'approve'},403)
  await guest('/api/community?item='+pending.id,undefined,404)
  await guest('/api/community?item='+live.id+'&preview=1',undefined,403)
  assert.equal(compileStats().studio.requests,before)
  await author(studio,{...pending,action:'withdraw'})
  await author(studio,{id:live.id,version:live.version+1,action:'unpublish'})
  await guest('/api/community?item='+live.id,undefined,404)
})
