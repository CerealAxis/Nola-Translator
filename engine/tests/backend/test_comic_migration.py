from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from uuid import uuid4

from PIL import Image
import pytest

from nola_translator_engine.backend.comics.formats import png_bytes
from nola_translator_engine.backend.comics.repository import LEGACY_MIGRATION_ID, Repository


def asset(root: Path, color: str):
  data = png_bytes(Image.new('RGB', (120, 160), color))
  digest = sha256(data).hexdigest()
  directory = root / 'assets'
  directory.mkdir(parents=True, exist_ok=True)
  (directory / f'{digest}.png').write_bytes(data)
  return digest, data


def project(model: str, assets: tuple[str, str, str], title='Legacy book'):
  chapter_id, page_id, region_id = (str(uuid4()) for _ in range(3))
  source, clean, rendered = assets
  return {
    'id': str(uuid4()), 'title': title, 'revision': 7, 'updatedAt': '2026-01-02T03:04:05+00:00',
    'pageCount': 1, 'chapterCount': 1,
    'config': {'sourceLanguage': 'ja', 'targetLanguage': 'zh', 'model': model, 'readingDirection': 'rtl',
      'detector': 'rtdetr', 'ocr': 'ppocrv6', 'repairMethod': 'lama', 'glossary': {'mode': 'auto'},
      'executionProviders': {}},
    'chapters': [{'id': chapter_id, 'title': 'Chapter 1'}],
    'pages': [{'id': page_id, 'chapterId': chapter_id, 'name': '001.png', 'width': 120, 'height': 160,
      'sourceAsset': source, 'cleanAsset': clean, 'renderedAsset': rendered,
      'hasClean': True, 'hasRendered': True, 'status': 'rendered',
      'regions': [{'id': region_id, 'sourceText': 'Hello', 'targetText': '你好',
        'x': 10, 'y': 20, 'width': 80, 'height': 60, 'confidence': .9,
        'locked': False, 'ignored': False, 'manuallyEdited': True, 'qa': [],
        'style': {'fontSize': 240, 'autoFontSize': False, 'angle': 3, 'fontFamily': 'Noto Sans SC',
          'fontWeight': 400, 'fontStyle': 'normal', 'strokeColor': '#ffffff', 'strokeWidth': 20,
          'lineSpacing': 1.15, 'color': '#111111', 'direction': 'horizontal', 'align': 'center'}}],
      'maskStrokes': [{'id': str(uuid4()), 'mode': 'erase', 'size': 12, 'points': [[20, 30], [30, 30]]}]}],
  }


def legacy_database(root: Path, projects, deleted=()):
  root.mkdir(parents=True, exist_ok=True)
  path = root / 'comic.sqlite3'
  with sqlite3.connect(path) as db:
    db.executescript('''
      CREATE TABLE projects(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE deleted_projects(id TEXT PRIMARY KEY);
      CREATE TABLE edits(project_id TEXT, operation_id TEXT UNIQUE, request TEXT, before_body TEXT,
        after_body TEXT, undone INTEGER DEFAULT 0, sequence INTEGER PRIMARY KEY AUTOINCREMENT);
      CREATE TABLE operations(operation_id TEXT PRIMARY KEY, request TEXT NOT NULL);
      CREATE TABLE jobs(id TEXT PRIMARY KEY, project_id TEXT, body TEXT NOT NULL, candidate TEXT, input_snapshot TEXT);
      PRAGMA user_version=1;
    ''')
    db.executemany('INSERT INTO projects VALUES(?,?)',
      [(item['id'], json.dumps(item, ensure_ascii=False)) for item in projects])
    db.executemany('INSERT INTO deleted_projects VALUES(?)', [(identifier,) for identifier in deleted])
  return path


@pytest.mark.parametrize('legacy_model', ['m2m100-418m', 'resource:m2m100-418m'])
def test_v123_library_migrates_projects_assets_deleted_state_and_models(tmp_path, legacy_model):
  root = tmp_path / 'comics'
  source, source_bytes = asset(root, 'white')
  clean, _ = asset(root, 'red')
  rendered, _ = asset(root, 'blue')
  assets = source, clean, rendered
  retired = project(legacy_model, assets, 'Retired model')
  custom = project('resource:private-translator', assets, 'Custom model')
  deleted = project('resource:private-deleted', assets, 'Deleted model')
  legacy_path = legacy_database(root, [retired, custom, deleted], [deleted['id']])
  legacy_bytes = legacy_path.read_bytes()
  original_bytes = b'original-format-is-kept-in-the-v1-library'
  original = root / 'assets' / f'{sha256(original_bytes).hexdigest()}.original'
  original.write_bytes(original_bytes)

  repository = Repository(root)

  assert {item['id'] for item in repository.summaries()} == {retired['id'], custom['id']}
  migrated = repository.get(retired['id'])
  assert migrated['config']['normalModel'] == 'resource:hy-mt2-1.8b-q3-k-m'
  assert migrated['config']['ocr'] == 'auto'
  assert migrated['config']['repairMethod'] == 'lama-manga'
  assert migrated['pages'][0]['regions'][0]['style']['fontSize'] == 200
  assert migrated['pages'][0]['regions'][0]['style']['strokeWidth'] == 10
  assert repository.get(custom['id'])['config']['normalModel'] == 'resource:private-translator'
  assert repository.asset_path(source).read_bytes() == source_bytes
  assert (root / 'assets' / f'{source}.png').is_file()
  assert original.read_bytes() == original_bytes

  with pytest.raises(ValueError, match='comicNotFound'):
    repository.get(deleted['id'])
  repository.delete([deleted['id']], restore=True)
  assert repository.get(deleted['id'])['config']['normalModel'] == 'resource:private-deleted'

  reopened = Repository(root)
  with reopened.connection() as db:
    assert db.execute('SELECT COUNT(*) FROM books').fetchone()[0] == 3
    marker = db.execute('SELECT source_version,result FROM migrations WHERE id=?', (LEGACY_MIGRATION_ID,)).fetchone()
  assert marker['source_version'] == 1
  assert json.loads(marker['result']) == {'assets': 3, 'pages': 3, 'projects': 3, 'remappedIds': 0}
  assert legacy_path.read_bytes() == legacy_bytes


def test_v123_migration_failure_rolls_back_books_and_keeps_legacy_database(tmp_path):
  root = tmp_path / 'comics'
  source, _ = asset(root, 'white')
  clean, _ = asset(root, 'red')
  rendered, _ = asset(root, 'blue')
  missing_bytes = png_bytes(Image.new('RGB', (120, 160), 'green'))
  missing_digest = sha256(missing_bytes).hexdigest()
  valid = project('resource:custom', (source, clean, rendered), 'Valid')
  missing = project('resource:custom', (missing_digest, clean, rendered), 'Missing asset')
  legacy_path = legacy_database(root, [valid, missing])
  legacy_bytes = legacy_path.read_bytes()

  with pytest.raises(ValueError, match='legacyComicAssetMissing'):
    Repository(root)

  assert legacy_path.read_bytes() == legacy_bytes
  with sqlite3.connect(root / 'library-v2.sqlite3') as db:
    assert db.execute('SELECT COUNT(*) FROM books').fetchone()[0] == 0
    assert db.execute('SELECT COUNT(*) FROM migrations').fetchone()[0] == 0

  (root / 'assets' / f'{missing_digest}.png').write_bytes(missing_bytes)
  recovered = Repository(root)
  assert {item['id'] for item in recovered.summaries()} == {valid['id'], missing['id']}
  with recovered.connection() as db:
    assert db.execute('SELECT COUNT(*) FROM books').fetchone()[0] == 2
    assert db.execute('SELECT COUNT(*) FROM migrations WHERE id=?', (LEGACY_MIGRATION_ID,)).fetchone()[0] == 1
  assert legacy_path.read_bytes() == legacy_bytes
