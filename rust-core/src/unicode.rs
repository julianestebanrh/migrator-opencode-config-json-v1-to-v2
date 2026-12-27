// JSON can carry escaped UTF-16 code units that Rust strings cannot represent.
// During the rare recovery path, use private-use scalars absent from the input
// as reversible tokens. Diagnostics still use positions in the original text.
use std::cell::{Cell, RefCell};
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Write;

thread_local! {
    static ACTIVE: RefCell<Option<Codec>> = const { RefCell::new(None) };
}

struct Codec {
    encode: HashMap<u16, char>,
    decode: HashMap<char, u16>,
    repaired: Cell<bool>,
}

fn unit(bytes: &[u8], start: usize) -> Option<u16> {
    let data = bytes.get(start..start + 6)?;
    if &data[..2] != b"\\u" {
        return None;
    }
    let mut unit = 0u16;
    for &digit in &data[2..] {
        unit = unit * 16 + (digit as char).to_digit(16)? as u16;
    }
    Some(unit)
}

fn high(unit: u16) -> bool {
    (0xd800..=0xdbff).contains(&unit)
}

fn low(unit: u16) -> bool {
    (0xdc00..=0xdfff).contains(&unit)
}

fn private_use(c: char) -> bool {
    matches!(c as u32, 0xe000..=0xf8ff | 0xf0000..=0xffffd | 0x100000..=0x10fffd)
}

fn codec(source: &str) -> Option<Codec> {
    // Normal JSON pays only for the short byte scan; actual supplementary
    // scalars and escaped placeholder-looking literals are never rewritten.
    let mut units = BTreeSet::new();
    let mut used = HashSet::new();
    let bytes = source.as_bytes();
    for (pos, _) in source.match_indices("\\u") {
        if let Some(code) = unit(bytes, pos) {
            if high(code) || low(code) {
                units.insert(code);
            }
            if let Some(c) = char::from_u32(code as u32).filter(|&c| private_use(c)) {
                used.insert(c);
            }
            if high(code) {
                if let Some(trail) = unit(bytes, pos + 6).filter(|&u| low(u)) {
                    let pair = 0x10000 + (((code - 0xd800) as u32) << 10) + (trail - 0xdc00) as u32;
                    if let Some(c) = char::from_u32(pair).filter(|&c| private_use(c)) {
                        used.insert(c);
                    }
                }
            }
        }
    }
    if units.is_empty() {
        return None;
    }
    used.extend(source.chars().filter(|&c| private_use(c)));
    let available = (0xe000..=0xf8ff)
        .chain(0xf0000..=0xffffd)
        .chain(0x100000..=0x10fffd)
        .filter_map(char::from_u32)
        .filter(|c| !used.contains(c));
    let count = units.len();
    let encode: HashMap<_, _> = units.into_iter().zip(available).collect();
    // If every private-use range is occupied, fail normally rather than
    // collide with real text and replace user data.
    if encode.len() != count {
        return None;
    }
    let decode = encode.iter().map(|(&unit, &c)| (c, unit)).collect();
    Some(Codec {
        encode,
        decode,
        repaired: Cell::new(false),
    })
}

pub(crate) fn with_codec<T>(source: &str, f: impl FnOnce() -> T) -> T {
    struct Restore(Option<Codec>);
    impl Drop for Restore {
        fn drop(&mut self) {
            ACTIVE.with(|active| active.replace(self.0.take()));
        }
    }
    let _restore = Restore(ACTIVE.with(|active| active.replace(codec(source))));
    f()
}

/// Called on an original, complete quoted token only after normal decoding
/// fails. Valid surrogate pairs and escaped backslashes remain untouched.
pub(crate) fn repair_string(raw: &str) -> Option<String> {
    ACTIVE.with(|active| {
        let active = active.borrow();
        let codec = active.as_ref()?;
        let bytes = raw.as_bytes();
        let mut out = String::new();
        let mut copied = 0;
        let mut pos = 0;
        while pos < bytes.len() {
            if bytes[pos] != b'\\' {
                pos += 1;
                continue;
            }
            if let Some(code) = unit(bytes, pos) {
                if high(code) && unit(bytes, pos + 6).is_some_and(low) {
                    pos += 12;
                    continue;
                }
                if let Some(&marker) = codec.encode.get(&code) {
                    out.push_str(&raw[copied..pos]);
                    out.push(marker);
                    copied = pos + 6;
                }
                pos += 6;
            } else {
                pos += 2;
            }
        }
        if copied == 0 {
            return None;
        }
        out.push_str(&raw[copied..]);
        codec.repaired.set(true);
        Some(out)
    })
}

pub(crate) fn was_repaired() -> bool {
    ACTIVE.with(|active| {
        active
            .borrow()
            .as_ref()
            .is_some_and(|codec| codec.repaired.get())
    })
}

/// Replace only request-local marker scalars in already serialized JSON.
/// The inserted backslash escapes are deliberately not escaped a second time.
pub(crate) fn restore_json(s: String) -> String {
    ACTIVE.with(|active| {
        let active = active.borrow();
        let Some(codec) = active.as_ref() else {
            return s;
        };
        let mut out = String::new();
        let mut copied = 0;
        for (pos, c) in s.char_indices() {
            if let Some(unit) = codec.decode.get(&c) {
                out.push_str(&s[copied..pos]);
                write!(out, "\\u{unit:04x}").expect("write to string");
                copied = pos + c.len_utf8();
            }
        }
        if copied == 0 {
            return s;
        }
        out.push_str(&s[copied..]);
        out
    })
}
