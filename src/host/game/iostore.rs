//! UE5 single-partition IoStore. Read export bundles individually, never bulk or shader chunks.
use flate2::read::{GzDecoder, ZlibDecoder};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};

const INVALID: &str = "invalidGameResource";

struct Index {
    assets: Vec<bool>,
    blocks: usize,
    block_size: usize,
    methods: usize,
    method_width: usize,
    directory: usize,
    meta: usize,
    stride: usize,
}

struct Chunk {
    first: usize,
    length: usize,
    meta: usize,
}

fn little(bytes: &[u8]) -> usize {
    let mut value = [0; 8];
    value[..bytes.len()].copy_from_slice(bytes);
    u64::from_le_bytes(value) as usize
}

// The directory is a linked tree. Ignore Engine content, including built-in editor and debug labels.
fn game_assets(mut bytes: &[u8], count: usize) -> Option<Vec<bool>> {
    if bytes.is_empty() {
        return Some(vec![true; count]);
    }
    fn word(bytes: &mut &[u8]) -> Option<usize> {
        Some(little(bytes.split_off(..4)?))
    }
    fn string(bytes: &mut &[u8]) -> Option<String> {
        let units = word(bytes)? as i32;
        let length = units.unsigned_abs() as usize;
        if units < 0 {
            let raw = bytes
                .split_off(..length.checked_mul(2)?)?
                .strip_suffix(&[0, 0])?;
            String::from_utf16(
                &raw.chunks_exact(2)
                    .map(|b| little(b) as u16)
                    .collect::<Vec<_>>(),
            )
            .ok()
        } else if units == 0 {
            Some(String::new())
        } else {
            let raw = bytes.split_off(..length)?.strip_suffix(&[0])?;
            Some(String::from_utf8_lossy(raw).into_owned())
        }
    }
    let mount = string(&mut bytes)?;
    let dir_count = word(&mut bytes)?;
    let dirs = bytes.split_off(..dir_count.checked_mul(16)?)?;
    let file_count = word(&mut bytes)?;
    let files = bytes.split_off(..file_count.checked_mul(12)?)?;
    let mut names = Vec::new();
    for _ in 0..word(&mut bytes)? {
        names.push(string(&mut bytes)?.eq_ignore_ascii_case("Engine"));
    }
    let mut assets = vec![false; count];
    if mount
        .split('/')
        .any(|name| name.eq_ignore_ascii_case("Engine"))
    {
        return Some(assets);
    }
    let mut stack = vec![0];
    let mut seen_dirs = vec![false; dir_count];
    let mut seen_files = vec![false; file_count];
    const NONE: usize = u32::MAX as usize;
    while let Some(index) = stack.pop() {
        if index == NONE {
            continue;
        }
        if std::mem::replace(seen_dirs.get_mut(index)?, true) {
            return None;
        }
        let dir = &dirs[index * 16..];
        stack.push(little(&dir[8..12]));
        let name = little(&dir[..4]);
        if name != NONE && *names.get(name)? {
            continue;
        }
        stack.push(little(&dir[4..8]));
        let mut file = little(&dir[12..16]);
        while file != NONE {
            if std::mem::replace(seen_files.get_mut(file)?, true) {
                return None;
            }
            let row = &files[file * 12..];
            *assets.get_mut(little(&row[8..12]))? = true;
            file = little(&row[4..8]);
        }
    }
    Some(assets)
}

impl Index {
    fn parse(toc: &[u8]) -> Option<Self> {
        if toc.len() < 144 || &toc[..16] != b"-==--==--==--==-" || !(5..=8).contains(&toc[16]) {
            return None;
        }
        let u32_at = |pos| little(&toc[pos..pos + 4]);
        // Only the compressed and indexed flags are supported. Reject signed, encrypted and on-demand data.
        if u32_at(20) != 144 || u32_at(32) != 12 || u32_at(52) != 1 || toc[80] & !9 != 0 {
            return None;
        }
        let count = u32_at(24);
        let block_size = u32_at(44);
        let method_width = u32_at(40);
        let seeds = u32_at(84).checked_add(u32_at(96))?;
        let blocks = 144usize
            .checked_add(count.checked_mul(22)?)?
            .checked_add(seeds.checked_mul(4)?)?;
        let methods = blocks.checked_add(u32_at(28).checked_mul(12)?)?;
        let directory = methods.checked_add(u32_at(36).checked_mul(method_width)?)?;
        let meta = directory.checked_add(u32_at(48))?;
        let stride = if toc[16] == 8 { 24 } else { 33 };
        if block_size == 0
            || block_size >= 1 << 24
            || meta.checked_add(count.checked_mul(stride)?)? != toc.len()
        {
            return None;
        }
        Some(Self {
            assets: game_assets(&toc[directory..meta], count)?,
            blocks,
            block_size,
            methods,
            method_width,
            directory,
            meta,
            stride,
        })
    }

    fn chunk(&self, toc: &[u8], index: usize) -> Option<Chunk> {
        if !*self.assets.get(index)? || toc[144 + index * 12 + 11] != 1 {
            return None;
        }
        let meta = self.meta + index * self.stride;
        if toc[meta + self.flag_offset()] & !1 != 0 {
            return None;
        }
        let start = 144 + self.assets.len() * 12 + index * 10;
        let numbers = &toc[start..start + 10];
        let big = |data: &[u8]| data.iter().fold(0usize, |n, &b| n << 8 | usize::from(b));
        let offset = big(&numbers[..5]);
        let length = big(&numbers[5..]);
        let first = self.blocks + offset / self.block_size * 12;
        let end = first + length.div_ceil(self.block_size) * 12;
        (offset % self.block_size == 0 && length > 0 && end <= self.methods).then_some(Chunk {
            first,
            length,
            meta,
        })
    }

    fn flag_offset(&self) -> usize {
        if self.stride == 24 {
            20
        } else {
            32
        }
    }

    fn unpack(
        &self,
        toc: &[u8],
        data: &mut File,
        chunk: &Chunk,
        oodle: &mut oozextract::Extractor,
    ) -> Option<Vec<u8>> {
        let mut result = Vec::new();
        let mut packed = Vec::new();
        while result.len() < chunk.length {
            let pos = chunk.first + result.len() / self.block_size * 12;
            let block = &toc[pos..pos + 12];
            let offset = little(&block[..5]);
            let size = little(&block[5..8]);
            let raw = little(&block[8..11]);
            if size == 0 || raw != self.block_size.min(chunk.length - result.len()) {
                return None;
            }
            data.seek(SeekFrom::Start(offset as u64)).ok()?;
            let start = result.len();
            result.resize(start + raw, 0);
            let out = &mut result[start..];
            if block[11] == 0 {
                if size != raw {
                    return None;
                }
                data.read_exact(out).ok()?;
                continue;
            }
            let method = self.methods + (block[11] as usize - 1) * self.method_width;
            let name = toc[..self.directory]
                .get(method..method + self.method_width)?
                .split(|&b| b == 0)
                .next()?;
            packed.resize(size, 0);
            data.read_exact(&mut packed).ok()?;
            match name {
                b"Oodle" => {
                    if oodle.read_from_slice(&packed, out).ok()? != raw {
                        return None;
                    }
                }
                b"Zlib" => ZlibDecoder::new(packed.as_slice()).read_exact(out).ok()?,
                b"Gzip" => GzDecoder::new(packed.as_slice()).read_exact(out).ok()?,
                _ => return None,
            }
        }
        let expected = &toc[chunk.meta..chunk.meta + 20];
        (&blake3::hash(&result).as_bytes()[..20] == expected).then_some(result)
    }
}

struct Field {
    key: usize,
    start: usize,
    end: usize,
    source: String,
}

// Base-history FText with an empty namespace and a generated 32-digit localization key.
fn field(bytes: &[u8], key: usize) -> Option<Field> {
    let record = bytes.get(key..)?;
    if key < 9
        || record.len() < 41
        || record[..4] != 33i32.to_le_bytes()
        || record[36] != 0
        || !record[4..36].iter().all(u8::is_ascii_hexdigit)
    {
        return None;
    }
    let start = if bytes[key - 4..key] == [0; 4] && bytes[key - 5] != 1 {
        key - 4
    } else if key >= 10 && bytes[key - 5..key] == [1, 0, 0, 0, 0] {
        key - 5
    } else {
        return None;
    };
    if bytes[start - 5..start] != [0; 5] {
        return None;
    }
    let units = i32::from_le_bytes(record[37..41].try_into().ok()?);
    let wide = units < 0;
    let size = units.unsigned_abs() as usize * if wide { 2 } else { 1 };
    let data = record.get(41..41 + size)?;
    let source = if wide {
        let raw = data.strip_suffix(&[0, 0])?;
        String::from_utf16(
            &raw.chunks_exact(2)
                .map(|b| little(b) as u16)
                .collect::<Vec<_>>(),
        )
        .ok()?
    } else {
        let raw = data.strip_suffix(&[0])?;
        if !raw.is_ascii() {
            return None;
        }
        std::str::from_utf8(raw).ok()?.to_owned()
    };
    if source.contains('\0') || !source.chars().any(char::is_alphabetic) {
        return None;
    }
    Some(Field {
        start,
        end: key + 41 + size,
        key,
        source,
    })
}

impl Field {
    fn available(&self) -> usize {
        self.end - self.start - 45
    }

    fn replace(&self, bytes: &mut [u8], target: &str) -> Result<(), String> {
        let wide = !target.is_ascii();
        let available = self.available();
        let extra = if wide {
            available % 2
        } else {
            usize::from(available > target.len() + 1)
        };
        let units = (available - extra) / if wide { 2 } else { 1 };
        if target.contains('\0')
            || target.encode_utf16().count() >= units
            || units > i32::MAX as usize
        {
            return Err("gameTextTooLong".into());
        }
        // Preserve the serialized width and all export offsets. The empty namespace can occupy 4 or 5 bytes.
        let key = self.start + 4 + extra;
        bytes.copy_within(self.key..self.key + 37, key);
        bytes[self.start..key].fill(0);
        bytes[self.start] = extra as u8;
        let count = if wide { -(units as i32) } else { units as i32 };
        bytes[key + 37..key + 41].copy_from_slice(&count.to_le_bytes());
        let out = &mut bytes[key + 41..self.end];
        out.fill(0);
        if wide {
            for (pair, unit) in out
                .chunks_exact_mut(2)
                .take(units - 1)
                .zip(target.encode_utf16().chain(std::iter::repeat(32)))
            {
                pair.copy_from_slice(&unit.to_le_bytes());
            }
        } else {
            out[..units - 1].fill(32);
            out[..target.len()].copy_from_slice(target.as_bytes());
        }
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    source: String,
    fixed_bytes: usize,
    locations: Vec<(usize, usize)>,
}

#[derive(Deserialize)]
struct Edits {
    digest: String,
    changes: BTreeMap<usize, BTreeMap<usize, String>>,
}

fn open(toc: &Path, write: bool) -> Option<(Vec<u8>, Index, File)> {
    let companion = toc.with_extension("ucas");
    if toc.with_extension("sig").try_exists().ok()? {
        return None;
    }
    for path in [toc, &companion] {
        let meta = path.symlink_metadata().ok()?;
        if super::offline::linked(&meta) || !meta.is_file() {
            return None;
        }
    }
    let bytes = fs::read(toc).ok()?;
    let index = Index::parse(&bytes)?;
    let file = File::options()
        .read(true)
        .write(write)
        .open(companion)
        .ok()?;
    Some((bytes, index, file))
}

pub(super) fn read(path: &Path) -> Result<Vec<u8>, String> {
    let Some((toc, index, mut data)) = open(path, false) else {
        return Ok(b"{}".to_vec());
    };
    let mut oodle = oozextract::Extractor::new();
    let mut entries = Vec::<Entry>::new();
    let mut ids = HashMap::new();
    let mut skipped = false;
    let mut decoded = false;
    for i in 0..index.assets.len() {
        let Some(chunk) = index.chunk(&toc, i) else {
            continue;
        };
        let Some(bytes) = index.unpack(&toc, &mut data, &chunk, &mut oodle) else {
            skipped = true;
            continue;
        };
        decoded = true;
        for (pos, &b) in bytes.iter().enumerate() {
            if b != 33 {
                continue;
            }
            let Some(field) = field(&bytes, pos) else {
                continue;
            };
            let id = (bytes[pos + 4..pos + 36].to_vec(), field.source.clone());
            let available = field.available();
            let next = entries.len();
            let slot = *ids.entry(id).or_insert_with(|| {
                entries.push(Entry {
                    source: field.source,
                    fixed_bytes: available,
                    locations: Vec::new(),
                });
                next
            });
            let entry = &mut entries[slot];
            entry.fixed_bytes = entry.fixed_bytes.min(available);
            entry.locations.push((i, pos));
        }
    }
    if skipped && !decoded {
        return Ok(b"{}".to_vec());
    }
    let digest = blake3::hash(&toc).to_hex().to_string();
    serde_json::to_vec(&serde_json::json!({ "digest": digest, "entries": entries }))
        .map_err(super::err)
}

pub(super) fn apply(path: &Path, edits: &[u8]) -> Result<(), String> {
    let edits: Edits = serde_json::from_slice(edits).map_err(|_| INVALID)?;
    let (mut toc, index, mut data) = open(path, true).ok_or(INVALID)?;
    if blake3::hash(&toc).to_hex().as_str() != edits.digest {
        return Err("gameChanged".into());
    }
    let mut oodle = oozextract::Extractor::new();
    for (i, changes) in edits.changes {
        let chunk = index.chunk(&toc, i).ok_or(INVALID)?;
        let mut bytes = index
            .unpack(&toc, &mut data, &chunk, &mut oodle)
            .ok_or("gameChanged")?;
        let mut end = 0;
        for (pos, target) in changes {
            let field = field(&bytes, pos).ok_or(INVALID)?;
            if field.start < end {
                return Err(INVALID.into());
            }
            field.replace(&mut bytes, &target)?;
            end = field.end;
        }
        // Append whole changed bundles as raw blocks. Shared data and the original game remain untouched.
        let mut offset = data.seek(SeekFrom::End(0)).map_err(super::err)?;
        let pad = (16 - offset % 16) % 16;
        data.write_all(&[0; 16][..pad as usize])
            .map_err(super::err)?;
        offset += pad;
        if offset + bytes.len() as u64 > 1 << 40 {
            return Err(INVALID.into());
        }
        for (block, raw) in bytes.chunks(index.block_size).enumerate() {
            let pos = chunk.first + block * 12;
            let size = raw.len().to_le_bytes();
            toc[pos..pos + 5].copy_from_slice(&offset.to_le_bytes()[..5]);
            toc[pos + 5..pos + 8].copy_from_slice(&size[..3]);
            toc[pos + 11] = 0;
            data.write_all(raw).map_err(super::err)?;
            offset += raw.len() as u64;
        }
        toc[chunk.meta..chunk.meta + 20].copy_from_slice(&blake3::hash(&bytes).as_bytes()[..20]);
        toc[chunk.meta + index.flag_offset()] = 0;
    }
    fs::write(path, toc).map_err(super::err)
}
