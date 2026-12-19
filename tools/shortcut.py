"""Build a credential-free Apple Shortcut for the production MyCloud origin."""
import argparse
import plistlib
import re
import subprocess
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEFAULT = 'https://mycloud-sayid.netlify.app'

# WorkflowKit condition codes. 'contains' (99) requires a separate comparison.
HAS_VALUE = 100
NO_VALUE = 101
LESS_THAN = 0


def uid():
    return str(uuid.uuid4()).upper()


def serial(kind, value):
    return dict(WFSerializationType=kind, Value=value)


def ref(value):
    return serial('WFTextTokenAttachment', value)


def text(value):
    if isinstance(value, str):
        return serial('WFTextTokenString', dict(string=value, attachmentsByRange={}))
    return serial('WFTextTokenString', dict(string='\ufffc', attachmentsByRange={'{0, 1}': value}))


def fields(**values):
    items = [dict(WFItemType=0, WFKey=text(k), WFValue=text(v)) for k,v in values.items()]
    return serial('WFDictionaryFieldValue', dict(WFDictionaryFieldValueItems=items))


def workflow(origin):
    target = origin + '/api/backup'
    filename = 'MyCloud-' + origin.split('//')[1] + '.txt'
    actions = []

    def add(name, **params):
        identifier = uid()
        params['UUID'] = identifier
        actions.append(dict(WFWorkflowActionIdentifier='is.workflow.actions.' + name,
                            WFWorkflowActionParameters=params))
        return dict(Type='ActionOutput', OutputUUID=identifier)

    def condition(value, op, **params):
        group = uid()
        add('conditional', GroupingIdentifier=group, WFControlFlowMode=0,
            WFInput=dict(Type='Variable', Variable=ref(value)), WFCondition=op, **params)
        return group

    def end(group, kind='conditional'):
        add(kind, GroupingIdentifier=group, WFControlFlowMode=2)

    def notify(message):
        add('notification', WFNotificationActionTitle='MyCloud', WFNotificationActionBody=message)

    def repeat(items):
        group = uid()
        add('repeat.each', WFInput=ref(items), GroupingIdentifier=group, WFControlFlowMode=0)
        return group

    def encode(value):
        return add('base64encode', WFEncodeMode='Encode', WFBase64LineBreakMode='None', WFInput=ref(value))

    def match(value, pattern):
        return add('text.match', WFMatchTextPattern=pattern, text=text(value))

    # Pairing passes a short-lived challenge as Shortcut Input. Never put a token in the workflow.
    code = add('gettext', WFTextActionText=text(dict(Type='ExtensionInput')))
    pairing = condition(code, HAS_VALUE)
    reply = add('downloadurl', WFURL=target+'/claim', WFHTTPMethod='POST',
                WFHTTPBodyType='File', WFRequestVariable=ref(code))
    valid = match(reply, r'^Bearer mc1\.[0-9a-f]{32}\.[0-9a-f]{64}$')
    ok = condition(valid, HAS_VALUE)
    credential = add('gettext', WFTextActionText=text(valid))
    add('documentpicker.save', WFInput=ref(credential), WFAskWhereToSave=False,
        WFFileDestinationPath=filename, WFSaveFileOverwrite=True)
    notify('Terhubung. Jalankan Backup MyCloud untuk mengizinkan akses foto.')
    add('conditional', GroupingIdentifier=ok, WFControlFlowMode=1)
    notify('Gagal terhubung. Buka MyCloud dan buat kode baru.')
    end(ok)
    add('exit')
    end(pairing)

    saved = add('documentpicker.open', WFGetFilePath=filename, WFFileErrorIfNotFound=False)
    missing = condition(saved, NO_VALUE)
    notify('Buka menu Backup di MyCloud lalu tekan Hubungkan iPhone.')
    add('exit')
    end(missing)
    auth = add('gettext', WFTextActionText=text(saved))
    add('nothing')
    def request(**params):
        return add('downloadurl', WFURL=target, WFHTTPMethod='POST', ShowHeaders=True,
                   WFHTTPHeaders=fields(Authorization=auth), WFHTTPBodyType='JSON',
                   WFJSONValues=fields(**params))

    def get(response, key):
        return add('getvalueforkey', WFInput=ref(response), WFDictionaryKey=key,
                   WFGetDictionaryValueType='Value')

    def require(response, pattern):
        state = get(response, 'state')
        error = condition(match(state, pattern), NO_VALUE)
        notify('Pemeriksaan terhenti. Jalankan lagi untuk melanjutkan.')
        add('exit')
        end(error)
        return state

    filters = [
        dict(Property='Media Type', Operator=4, Removable=True,
             Values=dict(Unit=4, Enumeration=serial('WFStringSubstitutableState','Image'))),
    ]
    photos = add('filter.photos', WFContentItemSortProperty='Date Taken',
                 WFContentItemSortOrder='Oldest First', WFContentItemLimitEnabled=False,
                 WFContentItemFilter=serial('WFContentPredicateTableTemplate',
                     dict(WFActionParameterFilterPrefix=1, WFContentPredicateBoundedDate=False,
                          WFActionParameterFilterTemplates=filters)))
    total = add('count', WFCountType='Items', Input=ref(photos))
    plan = request(action='plan', total=total)
    state = require(plan, '^(ready|caughtup)$')
    caught_up = condition(match(state, '^caughtup$'), HAS_VALUE)
    notify('Tidak ada foto baru dalam antrean. Lihat foto yang dilewati di MyCloud.')
    add('exit')
    end(caught_up)
    batch = get(plan, 'batch')
    first = get(plan, 'first')
    last = get(plan, 'last')
    page = add('getitemfromlist', WFItemSpecifier='Items in Range', List=ref(photos),
               WFItemRangeStart=ref(first), WFItemRangeEnd=ref(last))
    outer = repeat(page)
    photo = dict(Type='Variable', VariableName='Repeat Item')
    index = dict(Type='Variable', VariableName='Repeat Index')
    name = add('getitemname', WFInput=ref(photo))
    taken = dict(photo, Aggrandizements=[dict(Type='WFPropertyVariableAggrandizement',
                                               PropertyName='Date Taken')])
    date = add('format.date', WFDate=ref(taken), WFDateFormatStyle='Custom',
               WFDateFormat='yyyy-MM-dd HH:mm:ss', WFTimeFormatStyle='None')
    data = encode(photo)
    parts = match(data, '.{1,2097152}')
    count = add('count', WFCountType='Items', Input=ref(parts))
    fits = condition(count, LESS_THAN, WFNumberValue=13)
    # Hash the exact bytes represented by the chunks, including EXIF.
    raw = add('base64encode', WFEncodeMode='Decode', WFInput=ref(data))
    digest = add('hash', WFHashType='SHA256', WFInput=ref(raw))
    check = request(action='check', batch=batch, index=index, sha256=digest)
    state = require(check, '^(upload|duplicate)$')
    needed = condition(match(state, '^upload$'), HAS_VALUE)
    small = add('image.resize', WFImage=ref(photo), WFImageResizeWidth=320)
    jpg = add('image.convert', WFInput=ref(small), WFImageFormat='JPEG',
              WFImageCompressionQuality=0.7, WFImagePreserveMetadata=False)
    preview = encode(jpg)
    inner = repeat(parts)
    response = request(data=dict(Type='Variable', VariableName='Repeat Item 2'),
                       part=dict(Type='Variable', VariableName='Repeat Index 2'), count=count,
                       name=name, date=date, sha256=digest, preview=preview, encoding='raw',
                       batch=batch, index=index)
    require(response, '^(partial|done|duplicate)$')
    end(inner, 'repeat.each')
    end(needed)
    add('conditional', GroupingIdentifier=fits, WFControlFlowMode=1)
    skipped = request(action='oversize', batch=batch, index=index, name=name, count=count)
    require(skipped, '^skipped$')
    end(fits)
    end(outer, 'repeat.each')
    notify('Sesi selesai. Lihat progres di MyCloud atau jalankan kembali untuk melanjutkan.')
    return dict(WFWorkflowName='Backup MyCloud',WFWorkflowClientVersion='2605',
                WFWorkflowMinimumClientVersion=900,WFWorkflowMinimumClientVersionString='900',
                WFWorkflowIcon=dict(WFWorkflowIconStartColor=463140863, WFWorkflowIconGlyphNumber=59511),
                WFWorkflowHasShortcutInputVariables=True,WFWorkflowInputContentItemClasses=['WFStringContentItem'],
                WFWorkflowTypes=[],WFWorkflowActions=actions, WFWorkflowImportQuestions=[])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--origin', default=DEFAULT)
    parser.add_argument('--sign', action='store_true')
    args = parser.parse_args()
    if not re.fullmatch(r'https://[a-z0-9.-]+', args.origin):
        parser.error('Gunakan origin HTTPS tanpa path.')
    dest = ROOT / 'shortcuts'
    dest.mkdir(exist_ok=True)
    source = dest / 'Backup MyCloud.plist'
    source.write_bytes(plistlib.dumps(workflow(args.origin), sort_keys=False))
    print('Templat:', source, flush=True)
    (dest / 'origin.txt').write_text(args.origin+'\n')
    if args.sign:
        subprocess.run([str(dest / 'Siapkan Pintasan.command')], check=True)


if __name__ == '__main__':
    main()
