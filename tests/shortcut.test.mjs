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
    100, 100,           // pairing input and valid response
    100, 101, 100,      // diagnostic alert, missing file, diagnostic failure
    101, 100, 100,      // invalid credential, alert, connectivity test
    101, 100,           // invalid begin response
    100, 101, 100,      // diagnostic branch and no photo
    101, 100, 100,      // invalid plan and caught up
    101, 100,           // no encoded photo data
    101, 100,           // no chunks
    0,                  // count < 13
    101, 100, 100,      // invalid preflight and upload requested
    101, 100,           // invalid upload response
    101, 100,           // confirm photo before continuing
    101, 100,           // invalid skip response
    101, 100,           // server must confirm the entire batch
  ])
  const actions=Array.from(doc.getElementsByTagName('string'),node=>node.textContent)
  const diagnostic=actions.indexOf('^mycloud-test$')
  const begin=actions.indexOf('begin')
  const sample=actions.indexOf('is.workflow.actions.filter.photos')
  const normal=actions.lastIndexOf('is.workflow.actions.filter.photos')
  assert.ok(diagnostic>0 && diagnostic<begin && begin<sample && sample<normal)
  assert.ok(actions.slice(sample,normal).includes('is.workflow.actions.exit'))
  assert.ok(!actions.slice(sample,normal).includes('is.workflow.actions.downloadurl'))
  const nodes=Array.from(doc.getElementsByTagName('dict')).filter(node=>
    Array.from(node.childNodes).some(child=>child.textContent==='WFWorkflowActionIdentifier'))
  const byAction=name=>nodes.filter(node=>node.textContent.includes('is.workflow.actions.'+name))
  const output=node=>node.textContent.match(/\bUUID\s*([A-F0-9-]{36})/)[1]
  const page=byAction('getitemfromlist')[0]
  assert.match(page.textContent,/WFInput/)
  assert.ok(page.textContent.includes(output(byAction('filter.photos')[1])))
  const positions=byAction('getvalueforkey').find(node=>node.textContent.includes('positions'))
  assert.ok(byAction('repeat.each')[0].textContent.includes(output(positions)))
  assert.doesNotMatch(source,/NomorFoto|NomorBagian|Repeat Item 2/)
  const photoIndex=byAction('gettext').find(node=>node.textContent.includes('Repeat Item'))
  const part=byAction('gettext').find(node=>node.textContent.includes('Repeat Index'))
  const [,photo,chunk]=byAction('getitemfromlist')
  assert.ok(photo.textContent.includes(output(page)))
  assert.ok(photo.textContent.includes(output(photoIndex)))
  assert.ok(chunk.textContent.includes(output(part)))
  const requests=byAction('downloadurl').filter(node=>node.textContent.includes('sha256'))
  assert.equal(requests.length,3)
  for(const request of requests)assert.ok(request.textContent.includes(output(photoIndex)))
  assert.ok(requests[1].textContent.includes(output(part)))
  assert.ok(requests[1].textContent.includes(output(chunk)))
  assert.ok(actions.indexOf('confirm')>actions.lastIndexOf('is.workflow.actions.repeat.count'))
  assert.ok(actions.indexOf('confirm')<actions.lastIndexOf('is.workflow.actions.repeat.each'))
  assert.ok(actions.indexOf('finish')>actions.lastIndexOf('is.workflow.actions.repeat.each'))
  assert.ok(actions.includes('summary'))
  assert.equal((source.match(/<key>WFContentItemLimitEnabled<\/key>\s*<true\/>/g)||[]).length,2)
})
