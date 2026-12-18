use serde_json::{Map, Value};

// Document sessions contain only ordinary objects, dense arrays, primitives
// and Blink File references. Ignore unsupported snapshots without evaluating JS.
pub(super) struct Bytes<'a>(pub &'a [u8]);

impl<'a> Bytes<'a> {
    pub fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (data, rest) = self.0.split_at_checked(n)?;
        self.0 = rest;
        Some(data)
    }

    pub fn byte(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }

    pub fn number(&mut self) -> Option<usize> {
        let mut value = 0;
        for shift in (0..usize::BITS).step_by(7) {
            let b = self.byte()?;
            let part = (b & 127) as usize;
            if part > usize::MAX >> shift {
                return None;
            }
            value |= part << shift;
            if b < 128 {
                return Some(value);
            }
        }
        None
    }

    pub fn text(&mut self) -> Option<String> {
        let n = self.number()?.checked_mul(2)?;
        utf16(self.take(n)?, u16::from_be_bytes)
    }
}

pub(super) fn utf16(raw: &[u8], decode: fn([u8; 2]) -> u16) -> Option<String> {
    if raw.len() % 2 != 0 {
        return None;
    }
    let units = raw.chunks_exact(2).map(|s| decode([s[0], s[1]]));
    char::decode_utf16(units)
        .collect::<Result<String, _>>()
        .ok()
}

struct Session<'a> {
    data: Bytes<'a>,
    refs: Vec<Option<(Value, usize)>>,
    budget: usize,
}

impl Session<'_> {
    fn tag(&mut self) -> Option<u8> {
        while self.data.0.first() == Some(&0) {
            self.data.byte()?;
        }
        self.data.byte()
    }

    fn value(&mut self, depth: u32) -> Option<Value> {
        if depth > 24 {
            return None;
        }
        let tag = self.tag()?;
        let r = &mut self.data;
        match tag {
            b'_' | b'0' => Some(Value::Null),
            b'T' | b'F' => Some(Value::Bool(tag == b'T')),
            b'U' => Some(Value::from(r.number()?)),
            b'I' => {
                let z = i64::try_from(r.number()?).ok()?;
                Some(Value::from((z >> 1) ^ -(z & 1)))
            }
            b'N' => Some(Value::from(f64::from_le_bytes(r.take(8)?.try_into().ok()?))),
            b'"' | b'S' | b'c' => {
                let n = r.number()?;
                let s = r.take(n)?;
                Some(Value::String(match tag {
                    b'"' => s.iter().map(|b| char::from(*b)).collect(),
                    b'c' => utf16(s, u16::from_le_bytes)?,
                    _ => std::str::from_utf8(s).ok()?.to_owned(),
                }))
            }
            b'^' => {
                let (value, cost) = self.refs.get(r.number()?)?.as_ref()?;
                self.budget = self.budget.checked_sub(*cost)?;
                Some(value.clone())
            }
            b'o' | b'A' | b'\\' => {
                let index = self.refs.len();
                self.refs.push(None);
                let start = r.0.len();
                let budget = self.budget;
                let value = match tag {
                    b'o' => {
                        let mut item = Map::new();
                        while self.data.0.first()? != &b'{' {
                            let key = match self.value(depth + 1)? {
                                Value::String(s) => s,
                                Value::Number(n) => n.to_string(),
                                _ => return None,
                            };
                            item.insert(key, self.value(depth + 1)?);
                        }
                        self.data.byte()?;
                        if self.data.number()? != item.len() {
                            return None;
                        }
                        Value::Object(item)
                    }
                    b'A' => {
                        let n = self.data.number()?;
                        let mut array = Vec::new();
                        for _ in 0..n {
                            array.push(self.value(depth + 1)?)
                        }
                        if self.tag()? != b'$'
                            || self.data.number()? != 0
                            || self.data.number()? != n
                        {
                            return None;
                        }
                        Value::Array(array)
                    }
                    _ => {
                        if self.data.byte()? != b'e' {
                            return None;
                        }
                        Value::from(self.data.number()?)
                    }
                };
                let cost = start - self.data.0.len() + (budget - self.budget);
                self.refs[index] = Some((value.clone(), cost));
                Some(value)
            }
            _ => None,
        }
    }
}

pub(super) fn decode(raw: &[u8]) -> Option<Value> {
    let mut data = Bytes(raw);
    if data.byte()? != 0xff {
        return None;
    }
    let version = data.number()?;
    if version >= 21 {
        if data.byte()? != 0xfe {
            return None;
        }
        data.take(12)?;
    }
    if data.byte()? != 0xff || !(13..=16).contains(&data.number()?) {
        return None;
    }
    Session {
        data,
        refs: Vec::new(),
        budget: raw.len().saturating_mul(4),
    }
    .value(0)
}
