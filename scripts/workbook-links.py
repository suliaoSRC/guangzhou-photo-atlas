"""Add native external hyperlinks to the workbook exported by artifact-tool."""
import json
import os
import re
import zipfile
from collections import defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET


ROOT = Path(__file__).resolve().parents[1]
BOOK = ROOT / 'docs' / 'guangzhou-photo-atlas.xlsx'
LINKS = ROOT / '.cache' / 'workbook-links.json'
SHEETS = ('地点总表', '机位明细', '串游路线', '摄影练习')
MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships'
ET.register_namespace('', MAIN)
ET.register_namespace('r', REL)


def reference(row, col):
    letters = ''
    while col:
        col, letter = divmod(col - 1, 26)
        letters = chr(65 + letter) + letters
    return letters + str(row)


def add_links():
    by_sheet = defaultdict(list)
    for entry in json.loads(LINKS.read_text(encoding='utf-8')):
        if entry['target'].startswith('https://'):
            by_sheet[entry['sheet']].append(entry)
    temporary = BOOK.with_suffix('.next')
    with zipfile.ZipFile(BOOK) as source, zipfile.ZipFile(temporary, 'w', zipfile.ZIP_DEFLATED) as target:
        changes = {}
        for number, name in enumerate(SHEETS, 1):
            if not by_sheet[name]:
                continue
            document_path = f'xl/worksheets/sheet{number}.xml'
            relation_path = f'xl/worksheets/_rels/sheet{number}.xml.rels'
            document = ET.fromstring(source.read(document_path))
            relation = (ET.fromstring(source.read(relation_path)) if relation_path in source.namelist()
                        else ET.Element(f'{{{PACKAGE}}}Relationships'))
            links = ET.Element(f'{{{MAIN}}}hyperlinks')
            following = {'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'drawing',
                         'legacyDrawing', 'picture', 'tableParts', 'extLst'}
            insert_at = next((i for i, node in enumerate(document) if node.tag.split('}')[-1] in following), len(document))
            document.insert(insert_at, links)
            for i, entry in enumerate(by_sheet[name], 1):
                rid = f'rIdAtlasLink{i}'
                ET.SubElement(links, f'{{{MAIN}}}hyperlink',
                              {'ref': reference(entry['row'], entry['col']), f'{{{REL}}}id': rid})
                ET.SubElement(relation, f'{{{PACKAGE}}}Relationship',
                              {'Id': rid, 'Type': REL + '/hyperlink', 'Target': entry['target'], 'TargetMode': 'External'})
            changes[document_path] = ET.tostring(document, encoding='utf-8', xml_declaration=True)
            changes[relation_path] = ET.tostring(relation, encoding='utf-8', xml_declaration=True)
        for name in source.namelist():
            target.writestr(name, changes.pop(name) if name in changes else source.read(name))
        for name, content in changes.items():
            target.writestr(name, content)
    os.replace(temporary, BOOK)


if __name__ == '__main__':
    add_links()
