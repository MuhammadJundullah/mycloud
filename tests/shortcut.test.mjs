import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {DOMParser} from '@xmldom/xmldom'

test('Shortcuts checks input, match results and missing credentials without empty contains conditions',()=>{
  const source=readFileSync(new URL('../shortcuts/Backup MyCloud.plist',import.meta.url),'utf8')
  const doc=new DOMParser().parseFromString(source,'application/xml')
  const codes=Array.from(doc.getElementsByTagName('key'))
    .filter(key=>key.textContent==='WFCondition')
    .map(key=>{
      let value=key.nextSibling
      while(value && value.nodeType!==1)value=value.nextSibling
      assert.equal(value.nodeName,"integer")
      return Number(value.textContent)
    })
  // WorkflowKit: 100 = has a value, 101 = has no value. 99 needs a comparison string.
  assert.deepEqual(codes,[
    100, // pairing input
    100, // valid token
    101, // missing credential file
    101, // invalid plan
    100, // caught up
    0,   // count < 13
    101, // invalid preflight
    100, // upload requested
    101, // invalid upload response
    101, // invalid skip response
  ])
})
