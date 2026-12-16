"""Stream ZIP64 bundles and extract the platform-specific archives of verified binaries."""

import json
import os
import shutil
import stat
import sys
import tarfile
import zipfile
from pathlib import Path, PurePosixPath

mode, source, destination, *args = sys.argv[1:]
source, destination = Path(source), Path(destination)
done = 0


def transfer(src, dst, total, name):
    global done
    while chunk := src.read(4 * 1024 * 1024):
        dst.write(chunk)
        done += len(chunk)
        print(json.dumps(dict(current=done, total=total, detail=name)), flush=True)


def validate(archive):
    entries = archive.infolist()
    assert 0 < len(entries) <= 150000, 'invalidPackage'
    seen = set()
    for entry in entries:
        name = entry.orig_filename
        parts = name.rstrip('/').split('/')
        assert name == entry.filename and '\\' not in name and ':' not in name, 'invalidPackage'
        assert all(p and p not in ('.', '..') and p == p.rstrip(' .')
                   and not any(c in p for c in '<>"|?*') and not any(ord(c) < 32 for c in p)
                   and not Path(p).is_reserved() for p in parts), 'invalidPackage'
        assert not stat.S_ISLNK(entry.external_attr >> 16) and not entry.flag_bits & 1, 'invalidPackage'
        key = name.rstrip('/').casefold()
        assert key not in seen, 'invalidPackage'
        seen.add(key)
        assert (destination / name).resolve().is_relative_to(destination.resolve()), 'invalidPackage'
    total = sum(entry.file_size for entry in entries)
    assert shutil.disk_usage(destination).free >= total, 'insufficientSpace'
    return total


if mode == 'pack':
    files = sorted(source.rglob('*'))
    assert not any(p.is_symlink() or p.is_junction() for p in files), 'invalidPackage'
    files = [p for p in files if p.is_file()]
    total = sum(p.stat().st_size for p in files)
    with zipfile.ZipFile(destination, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        for path in files:
            name = path.relative_to(source).as_posix()
            with path.open('rb') as src, archive.open(name, 'w', force_zip64=True) as dst:
                transfer(src, dst, total, name)
elif mode == 'crisp':
    backend = args[0]
    expected = {'crispasr.dll', 'ggml-base.dll', 'ggml-cpu.dll', 'ggml.dll', 'whisper.dll', f'ggml-{backend}.dll'}
    if backend == 'cuda':
        expected.update({'cublas64_12.dll', 'cublasLt64_12.dll', 'cudart64_12.dll'})
    with zipfile.ZipFile(source) as archive:
        files = {PurePosixPath(n).name: n for n in archive.namelist()
                 if n.startswith('crispasr/') and n.lower().endswith('.dll')}
        assert files.keys() == expected, 'invalidPackage'
        folder = destination / 'crispasr' / backend
        folder.mkdir(parents=True)
        for name, member in files.items():
            with archive.open(member) as src, (folder / name).open('xb') as dst:
                shutil.copyfileobj(src, dst)
elif mode == 'llama' and os.name != 'nt':
    with tarfile.open(source, 'r:gz') as archive:
        files = [m for m in archive.getmembers() if not m.isdir()]
        strip = len({PurePosixPath(m.name).parts[0] for m in files}) == 1 and all('/' in m.name for m in files)

        def normalize(member, target):
            if strip:
                if '/' not in member.name:
                    return None
                member = member.replace(name=member.name.split('/', 1)[1])
            return tarfile.data_filter(member, target)

        archive.extractall(destination, filter=normalize)
else:
    with zipfile.ZipFile(source) as archive:
        total = validate(archive)
        if mode == 'llama':
            assert total <= 25 * 1024**3, 'invalidPackage'
        for entry in archive.infolist():
            path = destination / entry.filename
            if entry.is_dir():
                path.mkdir(parents=True, exist_ok=True)
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(entry) as src, path.open('wb' if mode == 'llama' else 'xb') as dst:
                if mode == 'llama':
                    shutil.copyfileobj(src, dst)
                else:
                    transfer(src, dst, total, entry.filename)
