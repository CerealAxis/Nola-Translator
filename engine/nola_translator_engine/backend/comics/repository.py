"""Transactional comic documents and immutable assets."""
from __future__ import annotations

from contextlib import closing, contextmanager
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import threading
from uuid import UUID, uuid4

from .schemas import Config, PageEdit, Region, Stroke


LEGACY_MIGRATION_ID = 'comic-library-v1-to-v2'
MIGRATED_M2M_MODEL = 'resource:hy-mt2-1.8b-q3-k-m'
LEGACY_M2M_MODELS = {'m2m100-418m', 'resource:m2m100-418m'}


def now():
  return datetime.now(timezone.utc).isoformat()


def identity():
  return str(uuid4())


def fingerprint(value):
  return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


class Repository:
  def __init__(self, root: Path):
    self.root = root.resolve()
    self.assets = self.root / 'assets-v2'
    self.assets.mkdir(parents=True, exist_ok=True)
    self.path = self.root / 'library-v2.sqlite3'
    self.lock = threading.RLock()
    with self.connection() as db:
      db.executescript('''
        CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY, request TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS edits(sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          book_id TEXT NOT NULL, before_body TEXT NOT NULL, after_body TEXT NOT NULL,
          undone INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS migrations(id TEXT PRIMARY KEY, source_version INTEGER NOT NULL,
          applied_at TEXT NOT NULL, result TEXT NOT NULL);
      ''')
      self._prune_operations(db)
      old_operations = db.execute("SELECT id FROM operations WHERE result<>'' OR length(request)<>64").fetchall()
      for row in old_operations:
        request = db.execute('SELECT request FROM operations WHERE id=?', (row['id'],)).fetchone()['request']
        db.execute("UPDATE operations SET request=?, result='' WHERE id=?",
                   (sha256(request.encode()).hexdigest(), row['id']))
      self._migrate_legacy_library(db)
      for row in db.execute('SELECT id,body FROM jobs').fetchall():
        job = json.loads(row['body'])
        if job['status'] in ('running', 'pausing', 'cancelling'):
          job.update(status='failed', error='interrupted', active=None)
          job['failedPageIds'] = list(dict.fromkeys(job.get('failedPageIds', []) + [p for p in job['pages'] if p not in job['done']]))
          db.execute('UPDATE jobs SET body=? WHERE id=?', (json.dumps(job), job['id']))

  def _migrate_legacy_library(self, db):
    if db.execute('SELECT 1 FROM migrations WHERE id=?', (LEGACY_MIGRATION_ID,)).fetchone():
      return
    legacy_path = self.root / 'comic.sqlite3'
    if not legacy_path.is_file():
      return
    applied_at = now()
    with closing(sqlite3.connect(legacy_path.as_uri() + '?mode=ro', uri=True)) as legacy:
      legacy.row_factory = sqlite3.Row
      version = legacy.execute('PRAGMA user_version').fetchone()[0]
      tables = {row['name'] for row in legacy.execute("SELECT name FROM sqlite_master WHERE type='table'")}
      if version != 1 or not {'projects', 'deleted_projects'} <= tables:
        raise ValueError('legacyComicSchemaUnsupported')
      deleted = {row['id'] for row in legacy.execute('SELECT id FROM deleted_projects')}
      result = {'projects': 0, 'pages': 0, 'assets': 0, 'remappedIds': 0}
      copied_assets = set()
      for row in legacy.execute('SELECT id,body FROM projects ORDER BY rowid'):
        raw = json.loads(row['body'])
        book = self._legacy_book(raw, row['id'] in deleted, applied_at, copied_assets)
        if db.execute('SELECT 1 FROM books WHERE id=?', (book['id'],)).fetchone():
          book['id'] = identity()
          result['remappedIds'] += 1
        db.execute('INSERT INTO books VALUES(?,?)', (book['id'], json.dumps(book, ensure_ascii=False)))
        result['projects'] += 1
        result['pages'] += len(book['pages'])
      result['assets'] = len(copied_assets)
      db.execute('INSERT INTO migrations VALUES(?,?,?,?)',
        (LEGACY_MIGRATION_ID, version, applied_at, json.dumps(result, sort_keys=True)))

  def _legacy_book(self, raw, deleted, applied_at, copied_assets):
    if not isinstance(raw, dict):
      raise ValueError('legacyComicInvalid')
    project_id = str(UUID(str(raw.get('id'))))
    revision = raw.get('revision', 0)
    if type(revision) is not int or revision < 0:
      raise ValueError('legacyComicInvalid')
    chapters = []
    for chapter in raw.get('chapters', []):
      chapters.append({'id': str(UUID(str(chapter['id']))), 'title': str(chapter['title'])})
    if not chapters:
      chapters = [{'id': identity(), 'title': '第 1 话'}]
    chapter_ids = {chapter['id'] for chapter in chapters}
    pages = [self._legacy_page(page, chapter_ids, chapters[0]['id'], copied_assets)
      for page in raw.get('pages', [])]
    book = dict(id=project_id, title=str(raw.get('title', '')), revision=revision,
      updatedAt=raw.get('updatedAt') if isinstance(raw.get('updatedAt'), str) else applied_at,
      pageCount=len(pages), chapterCount=len(chapters), config=self._legacy_config(raw.get('config')),
      chapters=chapters, pages=pages, jobs=[], quick=False, canUndo=False, canRedo=False)
    if deleted:
      book['deletedAt'] = applied_at
    return book

  def _legacy_page(self, raw, chapter_ids, fallback_chapter, copied_assets):
    if not isinstance(raw, dict):
      raise ValueError('legacyComicInvalid')
    page_id = str(UUID(str(raw.get('id'))))
    chapter_id = str(raw.get('chapterId', ''))
    if chapter_id not in chapter_ids:
      chapter_id = fallback_chapter
    width, height = raw.get('width'), raw.get('height')
    if type(width) not in (int, float) or type(height) not in (int, float) or width <= 0 or height <= 0:
      raise ValueError('legacyComicInvalid')
    source_asset = self._copy_legacy_asset(raw.get('sourceAsset'), copied_assets)
    clean_asset = self._copy_legacy_asset(raw.get('cleanAsset'), copied_assets) if raw.get('hasClean') else None
    rendered_asset = self._copy_legacy_asset(raw.get('renderedAsset'), copied_assets) if raw.get('hasRendered') else None
    regions = [self._legacy_region(region) for region in raw.get('regions', [])]
    strokes = [self._legacy_stroke(stroke) for stroke in raw.get('maskStrokes', [])
      if stroke.get('visible') is not False and stroke.get('opacity') != 0]
    status = raw.get('status')
    if rendered_asset:
      status = 'rendered'
    elif status not in ('imported', 'detected', 'recognized', 'translated', 'rendered'):
      status = 'translated' if any(region.get('targetText') for region in regions) else 'recognized' if regions else 'imported'
    elif status == 'rendered':
      status = 'translated' if any(region.get('targetText') for region in regions) else 'recognized' if regions else 'imported'
    revision = raw.get('revision', 0)
    if type(revision) is not int or revision < 0:
      revision = 0
    page = dict(id=page_id, chapterId=chapter_id, name=str(raw.get('name', '')), width=width, height=height,
      regions=regions, maskStrokes=strokes, sourceAsset=source_asset, status=status,
      hasClean=clean_asset is not None, hasRendered=rendered_asset is not None, revision=revision)
    if clean_asset:
      page['cleanAsset'] = clean_asset
    if rendered_asset:
      page['renderedAsset'] = rendered_asset
    self.validate_page({'regions': regions, 'maskStrokes': strokes}, page)
    return page

  def _copy_legacy_asset(self, digest, copied_assets):
    if not isinstance(digest, str) or len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest):
      raise ValueError('legacyComicAssetInvalid')
    if digest in copied_assets:
      return digest
    source = self.root / 'assets' / (digest + '.png')
    if not source.is_file():
      raise ValueError('legacyComicAssetMissing')
    data = source.read_bytes()
    if sha256(data).hexdigest() != digest:
      raise ValueError('legacyComicAssetInvalid')
    target = self.assets / (digest + '.png')
    if target.exists() and sha256(target.read_bytes()).hexdigest() != digest:
      raise ValueError('assetIntegrity')
    if not target.exists():
      temporary = self.assets / (identity() + '.tmp')
      try:
        try:
          os.link(source, temporary)
        except OSError:
          with temporary.open('xb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
      finally:
        temporary.unlink(missing_ok=True)
    copied_assets.add(digest)
    return digest

  @staticmethod
  def _legacy_config(raw):
    raw = raw if isinstance(raw, dict) else {}
    model = raw.get('model', '')
    if model in LEGACY_M2M_MODELS:
      model = MIGRATED_M2M_MODEL
    selection = raw.get('glossary')
    if not isinstance(selection, dict) or selection.get('mode') not in ('auto', 'off', 'selected'):
      selection = {'mode': 'auto'}
    elif selection.get('mode') == 'selected':
      identifiers = []
      for value in selection.get('libraryIds', []) if isinstance(selection.get('libraryIds'), list) else []:
        try:
          identifiers.append(str(UUID(str(value))))
        except ValueError:
          pass
      selection = {'mode': 'selected', 'libraryIds': identifiers}
    else:
      selection = {'mode': selection['mode']}
    repair = raw.get('repairMethod', 'auto')
    if repair == 'lama':
      repair = 'lama-manga'
    return Config(sourceLanguage=raw.get('sourceLanguage', 'ja'), targetLanguage=raw.get('targetLanguage', 'zh'),
      normalModel=model, detector=raw.get('detector') if raw.get('detector') in ('auto', 'ppocr', 'rtdetr', 'rfdetr-seg') else 'auto',
      ocr=raw.get('ocr') if raw.get('ocr') in ('auto', 'ppocr', 'manga-ocr') else 'auto',
      repairMethod=repair if repair in ('auto', 'lama-manga', 'telea', 'solid') else 'auto',
      glossary=selection).model_dump(mode='json')

  @staticmethod
  def _legacy_region(raw):
    if not isinstance(raw, dict):
      raise ValueError('legacyComicInvalid')
    old_style = raw.get('style') if isinstance(raw.get('style'), dict) else {}
    family = old_style.get('fontFamily')
    if not family and isinstance(raw.get('fontMatch'), dict):
      family = raw['fontMatch'].get('matchedFamily')
    align = old_style.get('align') if old_style.get('align') in ('left', 'center', 'right') else 'center'
    auto_font_size = old_style.get('autoFontSize')
    style = dict(fontSize=min(200, max(6, float(old_style.get('fontSize', 23)))),
      autoFontSize=True if auto_font_size is None else bool(auto_font_size), autoFont=False,
      color=old_style.get('color', '#222222'), strokeColor=old_style.get('strokeColor', '#ffffff'),
      strokeWidth=min(10, max(0, float(old_style.get('strokeWidth', 0)))),
      lineSpacing=old_style.get('lineSpacing', 1.4),
      direction=old_style.get('direction') if old_style.get('direction') in ('horizontal', 'vertical-rl') else 'horizontal',
      align=align, blockAlign=align, autoLineSpacing=False, autoAlign=False, autoBlockAlign=False,
      angle=old_style.get('angle', 0))
    if isinstance(family, str) and family:
      style['fontFamily'] = family
    value = dict(id=raw.get('id'), sourceText=raw.get('sourceText', ''), targetText=raw.get('targetText'),
      x=raw.get('x'), y=raw.get('y'), width=raw.get('width'), height=raw.get('height'),
      confidence=raw.get('confidence'), locked=bool(raw.get('locked') or raw.get('editLocked')),
      ignored=bool(raw.get('ignored') or raw.get('visible') is False),
      manuallyEdited=bool(raw.get('manuallyEdited')), style=style,
      qa=[item for item in raw.get('qa', []) if isinstance(item, str)][:20])
    for field in ('sourceQuad', 'sourceLines'):
      if raw.get(field) is not None:
        value[field] = raw[field]
    source_style = raw.get('sourceStyle')
    if isinstance(source_style, dict) and type(source_style.get('fontSize')) in (int, float):
      value['sourceFontSize'] = source_style['fontSize']
    return Region.model_validate(value).model_dump(mode='json', exclude_none=True)

  @staticmethod
  def _legacy_stroke(raw):
    if not isinstance(raw, dict):
      raise ValueError('legacyComicInvalid')
    return Stroke.model_validate({key: raw.get(key) for key in ('id', 'mode', 'size', 'points')}).model_dump(mode='json')

  @contextmanager
  def connection(self):
    with self.lock:
      db = sqlite3.connect(self.path, timeout=20)
      db.row_factory = sqlite3.Row
      db.execute('PRAGMA journal_mode=WAL')
      db.execute('PRAGMA foreign_keys=ON')
      try:
        with db:
          yield db
      finally:
        db.close()

  def asset(self, data: bytes, *, directory=None):
    digest = sha256(data).hexdigest()
    if directory is None:
      with self.lock:
        return self._write_asset(data, digest, self.assets)
    return self._write_asset(data, digest, directory)

  def _write_asset(self, data, digest, directory):
    target = directory / (digest + '.png')
    if not target.exists():
      temporary = directory / (identity() + '.tmp')
      try:
        with temporary.open('xb') as stream:
          stream.write(data)
          stream.flush()
          os.fsync(stream.fileno())
        os.replace(temporary, target)
      finally:
        temporary.unlink(missing_ok=True)
    return digest

  def asset_path(self, digest):
    if not isinstance(digest, str) or len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest):
      raise ValueError('invalidAsset')
    target = self.assets / (digest + '.png')
    if not target.is_file():
      raise ValueError('assetMissing')
    return target

  def _book(self, db, book_id, deleted=False):
    row = db.execute('SELECT body FROM books WHERE id=?', (str(book_id),)).fetchone()
    if not row:
      raise ValueError('comicNotFound')
    book = json.loads(row['body'])
    if book.get('deletedAt') and not deleted:
      raise ValueError('comicNotFound')
    return book

  def _write(self, db, book, bump=True):
    book['pageCount'] = len(book['pages'])
    book['chapterCount'] = len(book['chapters'])
    if bump:
      book['revision'] += 1
    book['updatedAt'] = now()
    db.execute('INSERT OR REPLACE INTO books VALUES(?,?)', (book['id'], json.dumps(book, ensure_ascii=False)))
    return book

  def _history_flags(self, db, book):
    states = db.execute('SELECT undone FROM edits WHERE book_id=?', (book['id'],)).fetchall()
    book['canUndo'] = any(not row['undone'] for row in states)
    book['canRedo'] = any(row['undone'] for row in states)
    return book

  def get(self, book_id):
    with self.connection() as db:
      return self._history_flags(db, self._book(db, book_id))

  def summaries(self):
    with self.connection() as db:
      books = [json.loads(row['body']) for row in db.execute('SELECT body FROM books')]
      return [{key: value for key, value in b.items() if key in (
        'id', 'title', 'revision', 'updatedAt', 'pageCount', 'chapterCount', 'config')}
        | {'coverPageId': b['pages'][0]['id'] if b['pages'] else None}
        for b in books if not b.get('quick') and not b.get('deletedAt')]

  def quick(self):
    with self.connection() as db:
      for row in db.execute('SELECT body FROM books'):
        book = json.loads(row['body'])
        if book.get('quick') and not book.get('deletedAt'):
          return self._history_flags(db, book)
      return self._write(db, self.new_book('快速翻译', quick=True), bump=False)

  def new_book(self, title, quick=False):
    return dict(id=identity(), title=title, revision=0, updatedAt=now(), pageCount=0,
      chapterCount=1, config=Config().model_dump(), chapters=[dict(id=identity(), title='第 1 话')],
      pages=[], jobs=[], quick=quick, canUndo=False, canRedo=False)

  def append(self, pages, title, book_id=None, quick=False):
    with self.connection() as db:
      book = self._book(db, book_id) if book_id else self.new_book(title, quick)
      chapter = book['chapters'][0]['id']
      existing = {p.get('sourceIdentity') for p in book['pages']}
      book['pages'].extend(p | {'chapterId': chapter} for p in pages if p.get('sourceIdentity') not in existing)
      if book.get('quick') and not existing:
        book['title'] = title
      return self._write(db, book)

  def save_workspace(self, book_id):
    with self.connection() as db:
      book = deepcopy(self._book(db, book_id))
      chapter_ids = {c['id']: identity() for c in book['chapters']}
      book.update(id=identity(), quick=False, revision=0, canUndo=False, canRedo=False)
      for chapter in book['chapters']:
        chapter['id'] = chapter_ids[chapter['id']]
      for page in book['pages']:
        page.update(id=identity(), chapterId=chapter_ids[page['chapterId']])
        for region in page['regions']:
          region['id'] = identity()
        for stroke in page.get('maskStrokes', []):
          stroke['id'] = identity()
      return self._write(db, book, bump=False)

  def delete(self, ids, restore=False):
    cancelled = []
    selected = {str(book_id) for book_id in ids}
    with self.connection() as db:
      for book_id in ids:
        book = self._book(db, book_id, deleted=True)
        book['deletedAt'] = None if restore else now()
        self._write(db, book)
      if not restore:
        for row in db.execute('SELECT body FROM jobs').fetchall():
          job = json.loads(row['body'])
          if job['bookId'] in selected and job['status'] not in ('completed', 'cancelled'):
            job.update(status='cancelled', active=None)
            self.write_job(db, job)
            cancelled.append(job['id'])
    return cancelled

  def mutate(self, book_id, request, *, preview=False, prepared_pages=None):
    digest = self._operation_digest(book_id, request)
    with self.connection() as db:
      replay = db.execute('SELECT request FROM operations WHERE id=?', (str(request.operationId),)).fetchone()
      if replay:
        if replay['request'] != digest:
          raise ValueError('revisionConflict')
        return self._history_flags(db, self._book(db, book_id))
      book = self._book(db, book_id)
      if book['revision'] != request.expectedRevision:
        raise ValueError('revisionConflict')
      command = request.command
      action = command.get('action')
      if action in ('undo', 'redo'):
        undone = action == 'redo'
        order = 'ASC' if undone else 'DESC'
        edit = db.execute(f'SELECT * FROM edits WHERE book_id=? AND undone=? ORDER BY sequence {order} LIMIT 1',
          (book['id'], int(undone))).fetchone()
        if edit:
          content = json.loads(edit['after_body'] if undone else edit['before_body'])
          for key, value in content.items():
            if key == 'pages':
              by_id = {page['id']: page for page in value}
              book['pages'] = [by_id.get(page['id'], page) for page in book['pages']]
            else:
              book[key] = value
          db.execute('UPDATE edits SET undone=? WHERE sequence=?', (int(not undone), edit['sequence']))
      else:
        before = {'config': deepcopy(book['config']), 'pages': deepcopy(book['pages'])}
        if action == 'configure':
          book['config'] = Config.model_validate(command['config']).model_dump(mode='json')
        elif action == 'savePages':
          edits = [PageEdit.model_validate(value).model_dump(mode='json') for value in command.get('pages', [])]
          if not edits or len({p['id'] for p in edits}) != len(edits):
            raise ValueError('invalidPage')
          by_id = {p['id']: p for p in book['pages']}
          for edited in edits:
            page = by_id.get(edited['id'])
            if not page:
              raise ValueError('invalidPage')
            self.validate_page(edited, page)
            existing_regions = {r['id']: r for r in page['regions']}
            for region in edited['regions']:
              region.pop('resolvedLayout', None)
              previous = existing_regions.get(region['id'])
              if region.get('sourceQuad') is None:
                source = previous or region
                x, y, w, h = (source[key] for key in ('x','y','width','height'))
                region['sourceQuad'] = source.get('sourceQuad') or [[x,y],[x+w,y],[x+w,y+h],[x,y+h]]
              if region['style'].get('fontFamily') is None:
                region['style'].pop('fontFamily', None)
              fields = ('x', 'y', 'width', 'height', 'sourceText', 'targetText', 'style', 'sourceQuad', 'textQuad')
              region['manuallyEdited'] = not previous or previous.get('manuallyEdited', False) or any(region.get(key) != previous.get(key) for key in fields)
            if edited.get('maskStrokes') is None:
              edited.pop('maskStrokes', None)
            page.update(edited)
            page['hasRendered'] = False
            page.pop('renderedAsset', None)
        elif action == 'applyProof':
          row = db.execute('SELECT body FROM jobs WHERE id=?', (command.get('jobId'),)).fetchone()
          job = json.loads(row['body']) if row else None
          if not job or job['bookId'] != book['id'] or job['status'] != 'completed':
            raise ValueError('invalidJob')
          changes = {c['id']: c for c in job.get('changes', [])}
          for page in book['pages']:
            for region in page['regions']:
              change = changes.get(region['id'])
              if change and region.get('targetText') == change['from']:
                region['targetText'] = change['to']
                page['hasRendered'] = False
                page.pop('renderedAsset', None)
        else:
          raise ValueError('invalidCommand')
        after = {'config': deepcopy(book['config']), 'pages': deepcopy(book['pages'])}
        changed = {p['id'] for p, next_page in zip(before['pages'], after['pages']) if fingerprint(p) != fingerprint(next_page)}
        before['pages'] = [p for p in before['pages'] if p['id'] in changed]
        after['pages'] = [p for p in after['pages'] if p['id'] in changed]
        if before['config'] == after['config']:
          before.pop('config')
          after.pop('config')
        db.execute('DELETE FROM edits WHERE book_id=? AND undone=1', (book['id'],))
        db.execute('INSERT INTO edits(book_id,before_body,after_body) VALUES(?,?,?)',
          (book['id'], json.dumps(before), json.dumps(after)))
        db.execute('DELETE FROM edits WHERE book_id=? AND sequence NOT IN (SELECT sequence FROM edits WHERE book_id=? ORDER BY sequence DESC LIMIT 60)', (book['id'], book['id']))
      if prepared_pages:
        for page in book['pages']:
          if page['id'] in prepared_pages:
            page.update(prepared_pages[page['id']])
        if action not in ('undo', 'redo'):
          affected = {page['id'] for page in after['pages']} | prepared_pages.keys()
          after['pages'] = [deepcopy(p) for p in book['pages'] if p['id'] in affected]
          db.execute('UPDATE edits SET after_body=? WHERE sequence=(SELECT MAX(sequence) FROM edits WHERE book_id=?)',
            (json.dumps(after), book['id']))
      self._write(db, book)
      self._history_flags(db, book)
      db.execute('INSERT INTO operations VALUES(?,?,?)', (str(request.operationId), digest, ''))
      self._prune_operations(db)
      if preview:
        db.rollback()
      return book

  @staticmethod
  def _operation_digest(book_id, request):
    serialized = json.dumps({'bookId': str(book_id), 'request': request.model_dump(mode='json')}, sort_keys=True)
    return sha256(serialized.encode()).hexdigest()

  @staticmethod
  def _prune_operations(db):
    db.execute('DELETE FROM operations WHERE rowid < (SELECT rowid FROM operations ORDER BY rowid DESC LIMIT 1 OFFSET 2047)')

  def is_replay(self, book_id, request):
    digest = self._operation_digest(book_id, request)
    with self.connection() as db:
      row = db.execute('SELECT request FROM operations WHERE id=?', (str(request.operationId),)).fetchone()
      if row and row['request'] != digest:
        raise ValueError('revisionConflict')
      return row is not None

  def validate_page(self, edit, page):
    ids = [r['id'] for r in edit['regions']]
    if len(ids) != len(set(ids)):
      raise ValueError('invalidRegion')
    for region in edit['regions']:
      if region['x'] + region['width'] > page['width'] + .1 or region['y'] + region['height'] > page['height'] + .1:
        raise ValueError('invalidRegion')
      points = (region.get('sourceQuad') or []) + (region.get('textQuad') or [])
      points += [point for line in region.get('sourceLines') or [] for point in line]
      for point in points:
        if not 0 <= point[0] <= page['width'] or not 0 <= point[1] <= page['height']:
          raise ValueError('invalidRegion')
    for stroke in edit.get('maskStrokes') or []:
      if any(not 0 <= p[0] <= page['width'] or not 0 <= p[1] <= page['height'] for p in stroke['points']):
        raise ValueError('invalidMask')

  def jobs(self):
    with self.connection() as db:
      return [json.loads(row['body']) for row in db.execute('SELECT body FROM jobs ORDER BY rowid')]

  def job(self, job_id):
    with self.connection() as db:
      row = db.execute('SELECT body FROM jobs WHERE id=?', (str(job_id),)).fetchone()
      if not row:
        raise ValueError('invalidJob')
      return json.loads(row['body'])

  def write_job(self, db, job):
    db.execute('INSERT OR REPLACE INTO jobs VALUES(?,?)', (job['id'], json.dumps(job)))


