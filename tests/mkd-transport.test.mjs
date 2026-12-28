import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchMkdCalendarSessions as read,MkdInvalidData} from '../src/mkd-readonly.mjs'
const args={baseUrl:'http://mkd',mic:'XETR',start:'2026-12-01',endExclusive:'2026-12-28'}
test('classify DNS without leaking provider details',async()=>{
 await assert.rejects(read({...args,fetchImpl:async()=>{throw new Error('secret',{cause:{code:'EAI_AGAIN'}})}}),{message:'MKD_NETWORK_UNAVAILABLE EAI_AGAIN headers /v1/calendars/sessions'})
})
test('response timeout stays transport, malformed payload fails closed',async()=>{
 for(const error of [new DOMException('late','TimeoutError'),new SyntaxError()]){
  const fetchImpl=async()=>({ok:true,json:async()=>{throw error}})
  await assert.rejects(read({...args,fetchImpl}),error instanceof SyntaxError?MkdInvalidData:/TIMEOUT body/)
 }
})
