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

    def encode(value):
        return add('base64encode', WFEncodeMode='Encode', WFBase64LineBreakMode='None', WFInput=ref(value))

    def match(value, pattern):
        return add('text.match', WFMatchTextPattern=pattern, text=text(value))

    # Pairing passes a short-lived challenge as Shortcut Input. Never put a token in the workflow.
    code = add('gettext', WFTextActionText=text(dict(Type='ExtensionInput')))
    # Charger automations can also supply input. Only redeem pairing challenges.
    challenge = match(code, r'^mcp1\.[a-f0-9]{32}\.[a-f0-9]{64}$')
    pairing = condition(challenge, HAS_VALUE)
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

    diagnostic = match(code, '^mycloud-test$')

    def alert(message):
        add('alert', WFAlertActionTitle='Backup MyCloud', WFAlertActionMessage=message,
            WFAlertActionCancelButtonShown=False)

    def testing(message):
        test = condition(diagnostic, HAS_VALUE)
        alert(message)
        end(test)

    def stop(message):
        test = condition(diagnostic, HAS_VALUE)
        alert(message)
        add('conditional', GroupingIdentifier=test, WFControlFlowMode=1)
        notify(message)
        end(test)
        add('exit')

    testing('1/4 • Membuka file akses di folder Shortcuts. Tes tidak mengunggah foto.')
    saved = add('documentpicker.open', WFGetFilePath=filename, WFFileErrorIfNotFound=False)
    missing = condition(saved, NO_VALUE)
    stop('A1 • File akses tidak ditemukan. Periksa iCloud Drive → Shortcuts atau hubungkan ulang.')
    end(missing)
    content = add('detect.text', WFInput=ref(saved))
    credential = match(content, r'Bearer mc1\.[0-9a-f]{32}\.[0-9a-f]{64}')
    invalid = condition(credential, NO_VALUE)
    stop('A2 • Isi file akses tidak terbaca. Hubungkan ulang dari MyCloud.')
    end(invalid)
    auth = add('gettext', WFTextActionText=text(credential))
    testing('2/4 • File akses terbaca. Memeriksa koneksi dan izin unggah di MyCloud.')

    def request(**params):
        return add('downloadurl', WFURL=target, WFHTTPMethod='POST', ShowHeaders=True,
                   WFHTTPHeaders=fields(Authorization=auth), WFHTTPBodyType='JSON',
                   WFJSONValues=fields(**params))

    def get(response, key):
        return add('getvalueforkey', WFInput=ref(response), WFDictionaryKey=key,
                   WFGetDictionaryValueType='Value')

    def require(response, pattern, message):
        state = get(response, 'state')
        error = condition(match(state, pattern), NO_VALUE)
        stop(message)
        end(error)
        return state

    filters = [
        dict(Property='Media Type', Operator=4, Removable=True,
             Values=dict(Unit=4, Enumeration=serial('WFStringSubstitutableState','Image'))),
    ]
    def find(limit):
        add('nothing')
        return add('filter.photos', WFContentItemSortProperty='Date Taken',
                   WFContentItemSortOrder='Oldest First', WFContentItemLimitEnabled=True,
                   WFContentItemLimitNumber=limit,
                   WFContentItemFilter=serial('WFContentPredicateTableTemplate',
                       dict(WFActionParameterFilterPrefix=1, WFContentPredicateBoundedDate=False,
                            WFActionParameterFilterTemplates=filters)))

    begin = request(action='begin')
    require(begin, '^authorized$', 'A3 • Server belum menerima akses. Cek koneksi atau hubungkan ulang.')
    test = condition(diagnostic, HAS_VALUE)
    alert('3/4 • Koneksi berhasil. Memeriksa izin baca satu foto tanpa mengunggahnya.')
    sample = find(1)
    no_photo = condition(sample, NO_VALUE)
    stop('A4 • Foto tidak ditemukan. Periksa izin Foto untuk Pintasan.')
    end(no_photo)
    add('image.resize', WFImage=ref(sample), WFImageResizeWidth=64)
    alert('4/4 • Izin dan pembacaan foto berhasil. Buka MyCloud dan jalankan backup.')
    add('exit')
    end(test)

    limit = get(begin, 'limit')
    photos = find(ref(limit))
    total = add('count', WFCountType='Items', Input=ref(photos))
    plan = request(action='plan', total=total, limit=limit)
    state = require(plan, '^(ready|caughtup)$', 'B1 • Daftar foto gagal diproses. Lihat status di MyCloud.')
    caught_up = condition(match(state, '^caughtup$'), HAS_VALUE)
    notify('Tidak ada foto baru dalam antrean. Lihat foto yang dilewati di MyCloud.')
    add('exit')
    end(caught_up)
    batch = get(plan, 'batch')
    first = get(plan, 'first')
    last = get(plan, 'last')
    page = add('getitemfromlist', WFItemSpecifier='Items in Range', WFInput=ref(photos),
               WFItemRangeStart=ref(first), WFItemRangeEnd=ref(last))
    positions = get(plan, 'positions')
    outer = uid()
    add('repeat.each', WFInput=ref(positions), GroupingIdentifier=outer, WFControlFlowMode=0)
    index = add('gettext', WFTextActionText=text(dict(Type='Variable', VariableName='Repeat Item')))
    photo = add('getitemfromlist', WFItemSpecifier='Item At Index',
                WFInput=ref(page), WFItemIndex=ref(index))
    name = add('getitemname', WFInput=ref(photo))
    taken = dict(photo, Aggrandizements=[dict(Type='WFPropertyVariableAggrandizement',
                                               PropertyName='Date Taken')])
    date = add('format.date', WFDate=ref(taken), WFDateFormatStyle='Custom',
               WFDateFormat='yyyy-MM-dd HH:mm:ss', WFTimeFormatStyle='None')
    data = encode(photo)
    missing_data = condition(data, NO_VALUE)
    stop('B6a • Pintasan tidak memperoleh data saat mengubah foto ke Base64.')
    end(missing_data)
    # Foundation can return zero matches for a large greedy bounded repeat.
    # Consume exact 2 MiB blocks, then take the remainder in a single match.
    parts = match(data, '.{2097152}|.+')
    count = add('count', WFCountType='Items', Input=ref(parts))
    empty = condition(match(count, '^[1-9][0-9]*$'), NO_VALUE)
    stop('B6b • Data foto terbaca, tetapi Pintasan gagal membaginya untuk diunggah.')
    end(empty)
    fits = condition(count, LESS_THAN, WFNumberValue=13)
    # Hash the exact bytes represented by the chunks, including EXIF.
    raw = add('base64encode', WFEncodeMode='Decode', WFInput=ref(data))
    digest = add('hash', WFHashType='SHA256', WFInput=ref(raw))
    check = request(action='check', batch=batch, index=index, sha256=digest)
    state = require(check, '^(upload|duplicate)$', 'B2 • Cek duplikat gagal. Lihat status di MyCloud.')
    needed = condition(match(state, '^upload$'), HAS_VALUE)
    small = add('image.resize', WFImage=ref(photo), WFImageResizeWidth=320)
    jpg = add('image.convert', WFInput=ref(small), WFImageFormat='JPEG',
              WFImageCompressionQuality=0.7, WFImagePreserveMetadata=False)
    preview = encode(jpg)
    inner = uid()
    add('repeat.count', WFRepeatCount=ref(count), GroupingIdentifier=inner, WFControlFlowMode=0)
    part = add('gettext', WFTextActionText=text(dict(Type='Variable', VariableName='Repeat Index')))
    chunk = add('getitemfromlist', WFItemSpecifier='Item At Index',
                WFInput=ref(parts), WFItemIndex=ref(part))
    response = request(data=chunk, part=part, count=count,
                       name=name, date=date, sha256=digest, preview=preview, encoding='raw',
                       batch=batch, index=index)
    require(response, '^(partial|done|duplicate)$', 'B3 • Pengiriman gagal. Lihat status di MyCloud.')
    end(inner, 'repeat.count')
    confirmed = request(action='confirm', batch=batch, index=index, sha256=digest)
    require(confirmed, '^confirmed$', 'B7 • Foto belum terverifikasi. Periksa aktivitas di MyCloud.')
    end(needed)
    add('conditional', GroupingIdentifier=fits, WFControlFlowMode=1)
    skipped = request(action='oversize', batch=batch, index=index, name=name, count=count)
    require(skipped, '^skipped$', 'B4 • Gagal mencatat foto besar. Lihat status di MyCloud.')
    end(fits)
    end(outer, 'repeat.each')
    result = request(action='finish', batch=batch)
    require(result, '^complete$', 'B5 • Sesi belum terverifikasi. Periksa aktivitas di MyCloud.')
    summary = get(result, 'summary')
    add('nothing')
    notify(text(summary))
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
