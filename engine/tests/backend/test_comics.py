from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path
from uuid import uuid4
import zipfile

from PIL import Image
import pytest

from nola_translator_engine.backend.comics import ComicService
from nola_translator_engine.backend.comics.formats import png_bytes, write_pdf
from nola_translator_engine.backend.comics.schemas import Attempt, Completion, ExportRequest, ImportRequest, JobRequest, Mutation

FONT = Path(__file__).resolve().parents[3] / 'src/renderer/assets/fonts/NotoSansCJK-SC-VF.otf'


@pytest.fixture
def service(tmp_path):
  return ComicService(tmp_path / 'library', FONT)


def source(tmp_path, name='page.png', size=(300, 420)):
  path = tmp_path / name
  Image.new('RGB', size, '#eeeeee').save(path)
  return path


def imported(service, tmp_path):
  return service.import_book(ImportRequest(paths=[str(source(tmp_path))]))


def bubble(text='Hello', target='你好'):
  return dict(id=str(uuid4()), x=20, y=30, width=180, height=180, sourceText=text,
    targetText=target, confidence=None, locked=False, ignored=False,
    style=dict(fontSize=28, fontFamily='Noto Sans SC', color='#222222', direction='horizontal',
      align='center', autoFontSize=True), qa=[])


def save(service, book, regions, strokes=None):
  page = dict(id=book['pages'][0]['id'], regions=regions)
  if strokes is not None:
    page['maskStrokes'] = strokes
  return asyncio.run(service.document(book['id'], Mutation(operationId=uuid4(),
    expectedRevision=book['revision'], command=dict(action='savePages', pages=[page]))))


def test_import_empty_library_real_dimensions_and_reopen(service, tmp_path):
  assert service.repository.summaries() == []
  book = imported(service, tmp_path)
  assert book['pages'][0]['width'] == 300
  assert book['pages'][0]['height'] == 420
  assert book['pages'][0]['regions'] == []
  reopened = ComicService(service.repository.root, FONT)
  assert reopened.repository.get(book['id'])['pages'] == book['pages']


def test_pdf_real_pages_and_range(service, tmp_path):
  path = tmp_path / 'book.pdf'
  path.write_bytes(write_pdf([Image.new('RGB', (200, 300), color) for color in ('red', 'blue', 'white')]))
  book = service.import_book(ImportRequest(paths=[str(path)], firstPage=2, lastPage=3, pdfDpi=200))
  assert len(book['pages']) == 2
  assert book['pages'][0]['width'] == 200
  image = service.image(book['pages'][0])
  assert image.getpixel((10, 10))[2] > 240


def test_text_render_and_separate_source(service, tmp_path):
  book = imported(service, tmp_path)
  book = save(service, book, [bubble(target='你好，世界。')])
  page = book['pages'][0]
  assert page['hasRendered']
  assert page['regions'][0]['resolvedLayout']['lines']
  assert page['renderedAsset'] != page['sourceAsset']
  assert service.image(page).getpixel((30, 30)) == (238, 238, 238)


def test_restore_brush_uses_source_pixels(service, tmp_path):
  book = imported(service, tmp_path)
  config = book['config'] | {'repairMethod':'solid'}
  config['renderSettings']['fillColor'] = '#ff0000'
  book = service.repository.mutate(book['id'], Mutation(operationId=uuid4(), expectedRevision=book['revision'], command={'action':'configure','config':config}))
  strokes = [dict(id=str(uuid4()), mode='erase', size=20, points=[[100, 100]]),
    dict(id=str(uuid4()), mode='restore', size=10, points=[[100, 100]])]
  book = save(service, book, [], strokes)
  cleaned = service.image(book['pages'][0], 'clean')
  assert cleaned.getpixel((100, 100)) == (238, 238, 238)
  assert cleaned.getpixel((108, 100)) == (255, 0, 0)


def test_task_pause_resume_results_and_stale_attempt(service, tmp_path):
  book = save(service, imported(service, tmp_path), [bubble()])
  task = service.create_job(JobRequest(projectId=book['id'], expectedRevision=book['revision'], kind='translate', pageIds=[book['pages'][0]['id']]))
  assert 'activePageId' not in service.public_job(task)
  service.control(task['id'], 'pause')
  assert service.claim() is None
  service.control(task['id'], 'resume')
  claim = service.claim()
  running = service.public_job(service.repository.jobs()[0])
  assert running['activePageId'] == claim['pageId']
  assert 'active' not in running
  attempt = Attempt(attemptId=claim['attemptId'], pageId=claim['pageId'])
  prepared = asyncio.run(service.prepare(task['id'], attempt))
  region = prepared['page']['regions'][0]
  result = asyncio.run(service.complete(task['id'], Completion(**attempt.model_dump(), translations=[{'id':region['id'],'text':'真实翻译'}])))
  assert result['status'] == 'completed' and result['progress'] == 100
  assert 'activePageId' not in service.public_job(result)
  assert service.repository.get(book['id'])['pages'][0]['regions'][0]['targetText'] == '真实翻译'
  with pytest.raises(ValueError, match='staleAttempt'):
    asyncio.run(service.complete(task['id'], Completion(**attempt.model_dump(), translations=[])))


def test_proof_candidate_and_adoption(service, tmp_path):
  book = save(service, imported(service, tmp_path), [bubble()])
  task = service.create_job(JobRequest(projectId=book['id'], expectedRevision=book['revision'], kind='proof', pageIds=[book['pages'][0]['id']]))
  claim = service.claim()
  token = Attempt(attemptId=claim['attemptId'], pageId=claim['pageId'])
  prepared = asyncio.run(service.prepare(task['id'], token))
  region = prepared['page']['regions'][0]
  result = asyncio.run(service.complete(task['id'], Completion(**token.model_dump(), translations=[{'id':region['id'],'text':'校对'}])))
  assert result['changes'][0]['to'] == '校对'
  book = service.repository.get(book['id'])
  assert book['pages'][0]['regions'][0]['targetText'] == '你好'
  book = asyncio.run(service.document(book['id'], Mutation(operationId=uuid4(), expectedRevision=book['revision'], command={'action':'applyProof','jobId':task['id']})))
  assert book['pages'][0]['regions'][0]['targetText'] == '校对'


@pytest.mark.parametrize('kind', ['png','jpg','images','cbz','pdf','json','labelplus'])
def test_all_exports_independent_readback(service, tmp_path, kind):
  book = save(service, imported(service, tmp_path), [bubble(target='原始词')])
  raw, mime = asyncio.run(service.export(book['id'], ExportRequest(kind=kind)))
  if kind in ('png','jpg'):
    with Image.open(io.BytesIO(raw)) as image:
      assert image.size == (300, 420)
  elif kind in ('images','cbz'):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
      assert archive.namelist() == ['0001.png']
  elif kind == 'pdf':
    import pypdfium2 as pdf
    with pdf.PdfDocument(raw) as document:
      assert len(document) == 1
  elif kind == 'json':
    exported = json.loads(raw)
    assert exported['pages'][0]['regions'][0]['targetText'] == '原始词'
    assert 'sourceAsset' not in exported['pages'][0]
  else:
    assert '原始词' in raw.decode('utf-8-sig')
    assert '>>>>>>>>[page.png]<<<<<<<<' in raw.decode('utf-8-sig')


def test_epub_spine_order_and_multiframe(service, tmp_path):
  path = tmp_path / 'book.epub'
  with zipfile.ZipFile(path,'w') as archive:
    archive.writestr('META-INF/container.xml','<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>')
    archive.writestr('OPS/book.opf','<package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>')
    for name,color in [('a','red'),('b','blue')]:
      archive.writestr(f'OPS/{name}.xhtml',f'<html><body><img src="{name}.png"/></body></html>')
      archive.writestr(f'OPS/{name}.png',png_bytes(Image.new('RGB',(100,120),color)))
  book=service.import_book(ImportRequest(paths=[str(path)]))
  assert [p['name'] for p in book['pages']] == ['b.png','a.png']
  gif=tmp_path/'animated.gif'
  Image.new('RGB',(50,60),'red').save(gif,save_all=True,append_images=[Image.new('RGB',(50,60),'blue')])
  all_frames=service.import_book(ImportRequest(paths=[str(gif)]))
  first=service.import_book(ImportRequest(paths=[str(gif)],firstFrame=True))
  assert len(all_frames['pages']) == 2
  assert len(first['pages']) == 1
