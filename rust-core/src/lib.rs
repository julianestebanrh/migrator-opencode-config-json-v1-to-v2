mod unicode;

use serde_json::{json, Map, Value};
use std::collections::HashMap;

type Obj = Map<String, Value>;
fn obj(v: &Value) -> Option<&Obj> {
    v.as_object()
}
fn has(v: &Value, k: &str) -> bool {
    obj(v).is_some_and(|o| o.contains_key(k))
}
fn empty() -> Value {
    Value::Object(Map::new())
}
fn record<const N: usize>(fields: [(&str, Value); N]) -> Value {
    let mut map = Map::with_capacity(N);
    for (key, value) in fields {
        map.insert(key.to_owned(), value);
    }
    Value::Object(map)
}
fn put(v: &mut Value, k: &str, x: Value) {
    v.as_object_mut().unwrap().insert(k.into(), x);
}
fn remove(v: &mut Value, k: &str) {
    if let Some(o) = v.as_object_mut() {
        o.shift_remove(k);
    }
}
fn might_be_index(key: &str) -> bool {
    key.as_bytes().first().is_some_and(u8::is_ascii_digit)
}
fn index_order(key: &str) -> u32 {
    if !might_be_index(key) || (key.len() > 1 && key.starts_with('0')) {
        return u32::MAX;
    }
    key.parse::<u32>().unwrap_or(u32::MAX)
}
fn entries(v: &Value) -> Vec<(String, Value)> {
    let Some(o) = obj(v) else { return vec![] };
    let mut e: Vec<_> = o.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
    // JavaScript enumerates array-index keys before other keys.
    if o.keys().any(|k| might_be_index(k)) {
        e.sort_by_key(|(k, _)| index_order(k));
    }
    e
}
enum OwnedEntries {
    Insertion(serde_json::map::IntoIter),
    Indexed(std::vec::IntoIter<(String, Value)>),
}
impl Iterator for OwnedEntries {
    type Item = (String, Value);
    fn next(&mut self) -> Option<Self::Item> {
        match self {
            Self::Insertion(entries) => entries.next(),
            Self::Indexed(entries) => entries.next(),
        }
    }
}
fn into_entries(v: Value) -> OwnedEntries {
    let Value::Object(map) = v else {
        return OwnedEntries::Insertion(Map::new().into_iter());
    };
    if !map.keys().any(|key| might_be_index(key)) {
        return OwnedEntries::Insertion(map.into_iter());
    }
    let mut entries: Vec<_> = map.into_iter().collect();
    entries.sort_by_key(|(key, _)| index_order(key));
    OwnedEntries::Indexed(entries.into_iter())
}
fn ordered_values_mut(map: &mut Obj, mut apply: impl FnMut(&str, &mut Value)) {
    if !map.keys().any(|key| might_be_index(key)) {
        for (key, value) in map.iter_mut() {
            apply(key, value);
        }
        return;
    }
    let mut entries: Vec<_> = map.iter_mut().collect();
    entries.sort_by_key(|(key, _)| index_order(key));
    for (key, value) in entries {
        apply(key, value);
    }
}
fn child(p: &[String], k: &str) -> Vec<String> {
    let mut p = p.to_vec();
    p.push(k.into());
    p
}
// Match JSON.stringify's decimal/exponent boundaries and its IEEE-754 numbers.
fn js_number(v: &Value) -> String {
    let n = v.as_f64().unwrap_or(0.0);
    if !n.is_finite() {
        return "null".into();
    }
    if n == 0.0 {
        return "0".into();
    }
    let sign = if n < 0.0 { "-" } else { "" };
    let shortest = n.abs().to_string();
    // Rust's shortest display can round decimal ties away from zero, whereas
    // ECMAScript chooses the even decimal. Fixed-precision formatting uses
    // ties-to-even; retain it only when it round-trips to the same number.
    let significant_count = shortest
        .split(['e', 'E'])
        .next()
        .unwrap()
        .chars()
        .filter(|c| c.is_ascii_digit())
        .skip_while(|c| *c == '0')
        .collect::<String>()
        .trim_end_matches('0')
        .len();
    let rounded = format!("{:.*e}", significant_count.saturating_sub(1), n.abs());
    let raw = if rounded.parse::<f64>().ok() == Some(n.abs()) {
        rounded
    } else {
        shortest
    };
    let (mantissa, exponent) = raw
        .split_once(['e', 'E'])
        .map(|(m, e)| (m, e.parse::<i32>().unwrap_or(0)))
        .unwrap_or((&raw, 0));
    let dot = mantissa.find('.').unwrap_or(mantissa.len()) as i32;
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let leading = digits.bytes().take_while(|c| *c == b'0').count();
    let significant = digits[leading..].trim_end_matches('0');
    let power = dot + exponent - leading as i32 - 1;
    if !(-6..21).contains(&power) {
        let mut chars = significant.chars();
        let first = chars.next().unwrap();
        let rest: String = chars.collect();
        return format!(
            "{sign}{first}{}{}e{}{power}",
            if rest.is_empty() { "" } else { "." },
            rest,
            if power >= 0 { "+" } else { "" }
        );
    }
    let decimal = power + 1;
    if decimal <= 0 {
        format!("{sign}0.{}{significant}", "0".repeat((-decimal) as usize))
    } else if decimal as usize >= significant.len() {
        format!(
            "{sign}{significant}{}",
            "0".repeat(decimal as usize - significant.len())
        )
    } else {
        let (left, right) = significant.split_at(decimal as usize);
        format!("{sign}{left}.{right}")
    }
}
fn write_string(s: &str, out: &mut String) {
    if !s.bytes().any(|b| b < 0x20 || b == b'"' || b == b'\\') {
        out.push('"');
        out.push_str(s);
        out.push('"');
    } else {
        out.push_str(&serde_json::to_string(s).unwrap());
    }
}
fn indentation(out: &mut String, level: usize) {
    for _ in 0..level {
        out.push_str("  ");
    }
}
fn write_members<'a>(
    entries: impl Iterator<Item = (&'a String, &'a Value)>,
    indent: Option<usize>,
    level: usize,
    out: &mut String,
) {
    for (i, (key, item)) in entries.enumerate() {
        if i > 0 {
            out.push(',');
        }
        if indent.is_some() {
            out.push('\n');
            indentation(out, level + 1);
        }
        write_string(key, out);
        out.push(':');
        if indent.is_some() {
            out.push(' ');
        }
        serialize_js(item, indent, level + 1, out);
    }
}
fn serialize_js(v: &Value, indent: Option<usize>, level: usize, out: &mut String) {
    match v {
        Value::Number(_) => out.push_str(&js_number(v)),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if indent.is_some() {
                    out.push('\n');
                    indentation(out, level + 1);
                }
                serialize_js(x, indent, level + 1, out);
            }
            if !a.is_empty() && indent.is_some() {
                out.push('\n');
                indentation(out, level);
            }
            out.push(']');
        }
        Value::Object(o) => {
            out.push('{');
            if o.keys().any(|k| might_be_index(k)) {
                let mut entries: Vec<_> = o.iter().collect();
                entries.sort_by_key(|(k, _)| index_order(k));
                write_members(entries.into_iter(), indent, level, out);
            } else {
                write_members(o.iter(), indent, level, out);
            }
            if !o.is_empty() && indent.is_some() {
                out.push('\n');
                indentation(out, level);
            }
            out.push('}');
        }
        Value::String(s) => write_string(s, out),
        _ => out.push_str(&serde_json::to_string(v).unwrap()),
    }
}
fn fmt(v: &Value) -> String {
    let mut out = String::new();
    serialize_js(v, None, 0, &mut out);
    unicode::restore_json(out)
}
fn pretty(v: &Value, capacity: usize) -> String {
    let mut out = String::with_capacity(capacity);
    serialize_js(v, Some(2), 0, &mut out);
    out.push('\n');
    unicode::restore_json(out)
}
fn unique(n: &[&str]) -> String {
    let mut out = String::new();
    for (index, note) in n.iter().enumerate() {
        if n[..index].contains(note) {
            continue;
        }
        if index > 0 {
            out.push_str(", ");
        }
        out.push_str(note);
    }
    out
}
fn rekey(
    v: &mut Value,
    old: &str,
    new: &str,
    value: Value,
    merge: impl FnOnce(Value, Value) -> Value,
) {
    if old != new && has(v, new) {
        let existing = std::mem::take(v.get_mut(new).expect("checked the native key"));
        remove(v, old);
        *v.get_mut(new).expect("native key retained") = merge(value, existing);
        return;
    }
    let mut out = Map::with_capacity(obj(v).map_or(0, Map::len));
    let mut value = Some(value);
    for (k, x) in into_entries(std::mem::take(v)) {
        if k == old {
            out.insert(new.to_owned(), value.take().expect("single object key"));
        } else {
            out.insert(k, x);
        }
    }
    *v = Value::Object(out);
}
fn canon(s: &str) -> &str {
    match s {
        "azure-cognitive-services" => "azure",
        "google-vertex-anthropic" => "google-vertex",
        _ => s,
    }
}
fn modelref(v: &Value) -> Value {
    if let Some(s) = v.as_str() {
        if let Some((p, rest)) = s.split_once('/') {
            if !p.is_empty() {
                return json!(format!("{}/{rest}", canon(p)));
            }
        }
    }
    v.clone()
}
fn variant(v: &Value, a: &Value) -> Value {
    if let (Some(m), Some(t)) = (v.as_str(), a.as_str()) {
        if !t.is_empty() && !m.contains('#') {
            return json!(format!("{m}#{t}"));
        }
    }
    v.clone()
}
fn same(a: &Value, b: &Value) -> bool {
    if let (Some(x), Some(y)) = (obj(a), obj(b)) {
        return x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w)));
    }
    if let (Some(x), Some(y)) = (a.as_array(), b.as_array()) {
        return x.len() == y.len() && x.iter().zip(y).all(|(v, w)| same(v, w));
    }
    if a.is_number() && b.is_number() {
        return a.as_f64() == b.as_f64();
    }
    a == b
}
struct Ctx<'a> {
    options: &'a Value,
    choices: Option<&'a Value>,
    changes: Vec<Value>,
    notices: Vec<Value>,
    conflicts: Vec<Value>,
    conflict_index: HashMap<String, usize>,
}
impl<'a> Ctx<'a> {
    fn new(options: &'a Value, choices: Option<&'a Value>) -> Self {
        Self {
            options,
            choices,
            changes: vec![],
            notices: vec![],
            conflicts: vec![],
            conflict_index: HashMap::new(),
        }
    }
    fn change(&mut self, p: &str, r: &str, m: &str) {
        self.changes.push(record([
            ("path", p.into()),
            ("rule", r.into()),
            ("message", m.into()),
        ]));
    }
    fn warn(&mut self, p: &str, c: &str, m: &str) {
        self.notices.push(record([
            ("path", p.into()),
            ("severity", "warn".into()),
            ("code", c.into()),
            ("message", m.into()),
        ]));
    }
    fn info(&mut self, p: &str, c: &str, m: &str) {
        self.notices.push(record([
            ("path", p.into()),
            ("severity", "info".into()),
            ("code", c.into()),
            ("message", m.into()),
        ]));
    }
    fn override_for(
        &mut self,
        p: &[impl AsRef<str>],
        a: &Value,
        b: &Value,
        origin: &str,
    ) -> Option<Value> {
        if a.is_object() != b.is_object() || a.is_array() != b.is_array() {
            return None;
        }
        if self.choices.is_none() && same(a, b) {
            return None;
        }
        let mut id =
            String::with_capacity(p.iter().map(|s| s.as_ref().len() + 3).sum::<usize>() + 2);
        id.push('[');
        for (index, segment) in p.iter().enumerate() {
            if index > 0 {
                id.push(',');
            }
            write_string(segment.as_ref(), &mut id);
        }
        id.push(']');
        let id = unicode::restore_json(id);
        if let Some(ch) = self.choices {
            return ch.get(&id).cloned();
        }
        let conflict = record([
            ("id", id.clone().into()),
            (
                "path",
                Value::Array(p.iter().map(|key| key.as_ref().into()).collect()),
            ),
            ("v1", a.clone()),
            ("v2", b.clone()),
            ("selected", "v2".into()),
            ("origin", origin.into()),
        ]);
        if let Some(&index) = self.conflict_index.get(&id) {
            self.conflicts[index] = conflict;
        } else {
            self.conflict_index.insert(id, self.conflicts.len());
            self.conflicts.push(conflict);
        }
        None
    }
    fn choose(&mut self, p: &[String], a: Option<&Value>, b: &Value, origin: &str) -> Value {
        a.and_then(|a| self.override_for(p, a, b, origin))
            .unwrap_or_else(|| b.clone())
    }
    fn merge(&mut self, p: &[String], a: &Value, b: &Value, origin: &str) -> Value {
        if a.is_object() && b.is_object() {
            let mut out = empty();
            for (k, v) in entries(b) {
                let n = if has(a, &k) {
                    self.merge(&child(p, &k), &a[&k], &v, origin)
                } else {
                    v
                };
                put(&mut out, &k, n);
            }
            for (k, v) in entries(a) {
                if !has(b, &k) {
                    put(&mut out, &k, v);
                }
            }
            out
        } else {
            self.choose(p, Some(a), b, origin)
        }
    }
}
fn p(s: &[&str]) -> Vec<String> {
    s.iter().map(|x| (*x).into()).collect()
}
fn action(s: &str) -> &str {
    match s {
        "bash" => "shell",
        "task" => "subagent",
        "write" | "patch" | "multiedit" => "edit",
        _ => s,
    }
}
fn rule(a: &str, r: &str, e: &Value, ctx: &mut Ctx, path: &str) -> Option<Value> {
    if matches!(a, "doom_loop" | "lsp") {
        ctx.warn(
            path,
            "permission-action-removed",
            &format!("`{a}` is not a V2 permission action; the rule was dropped."),
        );
        return None;
    }
    if !e
        .as_str()
        .is_some_and(|s| matches!(s, "allow" | "deny" | "ask"))
    {
        ctx.warn(
            path,
            "permission-invalid",
            &format!("Invalid effect {}; the rule was skipped.", fmt(e)),
        );
        return None;
    }
    Some(json!({"action":action(a),"resource":r,"effect":e}))
}
fn valid_rule(v: &Value) -> bool {
    v["action"].is_string()
        && v["resource"].is_string()
        && v["effect"]
            .as_str()
            .is_some_and(|s| matches!(s, "allow" | "deny" | "ask"))
}
fn selector(v: &Value) -> String {
    fmt(&json!([v["action"], v["resource"]]))
}
fn unshadowed(earlier: Vec<Value>, later: &[Value]) -> Vec<Value> {
    let mut seen: HashMap<String, bool> = HashMap::new();
    fn record(v: &Value, s: &mut HashMap<String, bool>) {
        let cover =
            v["effect"] != "allow" || !v["action"].as_str().unwrap_or("").contains(['*', '?']);
        let k = selector(v);
        let old = s.get(&k).copied().unwrap_or(false);
        s.insert(k, cover || old);
    }
    for v in later {
        if valid_rule(v) {
            record(v, &mut seen);
        }
    }
    let mut kept = vec![];
    for v in earlier.into_iter().rev() {
        if valid_rule(&v) {
            let coverage = seen.get(&selector(&v)).copied();
            if coverage == Some(true) || (coverage == Some(false) && v["effect"] == "allow") {
                continue;
            }
            record(&v, &mut seen);
        }
        kept.push(v);
    }
    kept.reverse();
    kept
}
fn permissions(input: &Value, ctx: &mut Ctx, path: &str) -> Vec<Value> {
    let join = |s: &str| {
        if path.is_empty() {
            s.to_owned()
        } else {
            format!("{path}.{s}")
        }
    };
    let mut rules = vec![];
    if let Some(perm) = input.get("permission") {
        if perm.is_string() {
            rules.extend(rule("*", "*", perm, ctx, &join("permission")));
        } else if perm.is_object() {
            for (name, v) in entries(perm) {
                let pp = join(&format!("permission.{name}"));
                if v.is_string() {
                    rules.extend(rule(&name, "*", &v, ctx, &pp));
                } else if v.is_object() {
                    for (pat, e) in entries(&v) {
                        rules.extend(rule(&name, &pat, &e, ctx, &format!("{pp}.{pat}")));
                    }
                } else {
                    ctx.warn(
                        &pp,
                        "permission-invalid",
                        "Expected an effect string or a pattern map; entry skipped.",
                    );
                }
            }
        } else {
            ctx.warn(
                &join("permission"),
                "permission-invalid",
                "Unsupported value; it was skipped.",
            );
        }
    }
    if let Some(tools) = input.get("tools") {
        if !tools.is_object() {
            ctx.warn(
                &join("tools"),
                "tools-invalid",
                "`tools` is not an object; it was skipped.",
            );
            return rules;
        }
        let mut defaults = vec![];
        for (name, v) in entries(tools) {
            let pp = join(&format!("tools.{name}"));
            if let Some(b) = v.as_bool() {
                defaults.extend(rule(
                    &name,
                    "*",
                    &json!(if b { "allow" } else { "deny" }),
                    ctx,
                    &pp,
                ));
            } else {
                ctx.warn(&pp, "tools-invalid", "Expected a boolean; entry skipped.");
            }
        }
        let mut result = unshadowed(defaults, &rules);
        result.extend(rules);
        return result;
    }
    rules
}
fn merge_rules(
    legacy: Vec<Value>,
    native: &[Value],
    ctx: &mut Ctx,
    path: &[String],
    origin: &str,
) -> Vec<Value> {
    let earlier: HashMap<_, _> = legacy
        .iter()
        .filter(|v| valid_rule(v))
        .map(|v| (selector(v), v.clone()))
        .collect();
    let last: HashMap<_, _> = native
        .iter()
        .enumerate()
        .filter(|(_, v)| valid_rule(v))
        .map(|(i, v)| (selector(v), i))
        .collect();
    let mut resolved = vec![];
    for (i, v) in native.iter().enumerate() {
        let mut v = v.clone();
        if valid_rule(&v) {
            let key = selector(&v);
            if last.get(&key) == Some(&i) {
                if let Some(a) = earlier.get(&key) {
                    let mut pp = path.to_vec();
                    pp.push(v["action"].as_str().unwrap().into());
                    pp.push(v["resource"].as_str().unwrap().into());
                    pp.push("effect".into());
                    let e = ctx.choose(&pp, a.get("effect"), &v["effect"], origin);
                    put(&mut v, "effect", e);
                }
            }
        }
        resolved.push(v);
    }
    let mut result = unshadowed(legacy, &resolved);
    result.extend(resolved);
    result
}
fn top_permissions(cfg: &mut Value, ctx: &mut Ctx) {
    let Some(first) = obj(cfg)
        .and_then(|o| o.keys().find(|k| *k == "permission" || *k == "tools"))
        .cloned()
    else {
        return;
    };
    let rules = permissions(cfg, ctx, "");
    let other = if first == "permission" {
        "tools"
    } else {
        "permission"
    };
    let had = has(cfg, other);
    remove(cfg, other);
    if rules.is_empty() && !cfg["permissions"].is_array() {
        remove(cfg, &first);
        ctx.change(&first, "permissions", &format!("Removed empty `{first}`"));
        return;
    }
    let n = rules.len();
    rekey(cfg, &first, "permissions", json!(rules), |_, native| {
        if let Some(a) = native.as_array() {
            json!(merge_rules(
                rules.clone(),
                a,
                ctx,
                &p(&["permissions"]),
                "merge"
            ))
        } else {
            json!(rules)
        }
    });
    let start = if had {
        "`permission` and `tools` merged into".into()
    } else {
        format!("`{first}` converted to")
    };
    ctx.change(
        &first,
        "permissions",
        &format!(
            "{start} an ordered `permissions` array ({n} rule{})",
            if n == 1 { "" } else { "s" }
        ),
    );
}
fn merge_alias(ctx: &mut Ctx, path: &str, legacy: Value, native: Value, kind: &str) -> Value {
    let Value::Object(mut native) = native else {
        return native;
    };
    if !legacy.is_object() {
        return Value::Object(native);
    }
    ordered_values_mut(&mut native, |k, v| {
        let Some(earlier) = legacy.get(k) else {
            return;
        };
        ctx.warn(
            &format!("{path}.{k}"),
            "v1-v2-conflict",
            "Defined in both V1 and V2; missing fields are filled from V1.",
        );
        if kind == "agents" {
            if let (Some(a), Some(b)) = (earlier.as_object(), v.as_object_mut()) {
                ordered_values_mut(b, |key, value| {
                    let Some(previous) = a.get(key) else {
                        return;
                    };
                    if key == "permissions" && previous.is_array() && value.is_array() {
                        *value = Value::Array(merge_rules(
                            previous.as_array().unwrap().clone(),
                            value.as_array().unwrap(),
                            ctx,
                            &p(&[path, k, key]),
                            "merge",
                        ));
                    } else if previous.is_object() && value.is_object() {
                        *value = ctx.merge(&p(&[path, k, key]), previous, value, "merge");
                    } else if let Some(replacement) =
                        ctx.override_for(&[path, k, key], previous, value, "merge")
                    {
                        *value = replacement;
                    }
                });
                for (key, value) in a {
                    if !b.contains_key(key) {
                        b.insert(key.clone(), value.clone());
                    }
                }
                return;
            }
        }
        if kind == "providers" {
            *v = merge_provider(ctx, &p(&[path, k]), earlier, v);
        } else if earlier.is_object() && v.is_object() {
            *v = ctx.merge(&p(&[path, k]), earlier, v, "merge");
        } else if let Some(replacement) = ctx.override_for(&[path, k], earlier, v, "merge") {
            *v = replacement;
        }
    });
    for (k, v) in into_entries(legacy) {
        if !native.contains_key(&k) {
            native.insert(k, v);
        }
    }
    Value::Object(native)
}
fn fill_missing(a: &Value, b: &Value) -> Value {
    if !a.is_object() || !b.is_object() {
        return b.clone();
    }
    let mut out = empty();
    for (k, v) in entries(b) {
        let n = if has(a, &k) {
            fill_missing(&a[&k], &v)
        } else {
            v
        };
        put(&mut out, &k, n);
    }
    for (k, v) in entries(a) {
        if !has(b, &k) {
            put(&mut out, &k, v);
        }
    }
    out
}
fn convert_agent(a: Value, ctx: &mut Ctx, path: &str, legacy: bool, primary: bool) -> Value {
    if !a.is_object() {
        return a;
    }
    // A native agent with none of the legacy fields is already in V2 form.
    if !legacy
        && !primary
        && ![
            "prompt",
            "disable",
            "maxSteps",
            "tools",
            "permission",
            "temperature",
            "top_p",
            "options",
            "name",
            "variant",
        ]
        .iter()
        .any(|key| has(&a, key))
    {
        return a;
    }
    let a = &a;
    let name = path.split_once('.').map(|x| x.1).unwrap_or(path);
    let target = p(&["agents", name]);
    let mut out = empty();
    let mut notes = vec![];
    let mut rules: Option<Vec<Value>> = None;
    let haslegacy = has(a, "permission") || has(a, "tools");
    for (k, v) in entries(a) {
        match k.as_str() {
            "prompt"|"disable"|"maxSteps" => {
                let to=match k.as_str() {"prompt"=>"system","disable"=>"disabled",_=>"steps"};
                if !has(a,to) {put(&mut out,to,v);}
                notes.push(match k.as_str() {"prompt"=>"prompt → system","disable"=>"disable → disabled",_=>"maxSteps → steps"});
            }
            "system"|"disabled"|"steps" => {
                let alias=match k.as_str() {"system"=>"prompt","disabled"=>"disable",_=>"maxSteps"};
                let n=ctx.choose(&child(&target,&k),a.get(alias),&v,path); put(&mut out,&k,n);
            }
            "model" => {
                let m=if legacy {modelref(&v)} else {v.clone()}; let n=variant(&m,&a["variant"]);
                if n!=v {notes.push("model + variant → model#variant");} put(&mut out,&k,n);
            }
            "variant" => if !has(a,"model") {ctx.warn(&format!("{path}.variant"),"variant-without-model","`variant` has no `model` to join and was removed.");},
            "tools"|"permission" => {
                if !has(a,"permissions") {
                    let r=rules.get_or_insert_with(||permissions(a,ctx,path)).clone(); put(&mut out,"permissions",json!(r));
                }
                notes.push("permission/tools → permissions");
            }
            "permissions" => {
                if haslegacy {
                    let r=rules.get_or_insert_with(||permissions(a,ctx,path)).clone();
                    let n=if let Some(native)=v.as_array() {json!(merge_rules(r,native,ctx,&child(&target,"permissions"),path))} else {json!(r)};
                    put(&mut out,&k,n);
                } else {put(&mut out,&k,v);}
            }
            "temperature"|"top_p"|"options" => ctx.warn(&format!("{path}.{k}"),"agent-sampling-removed",&format!("Agent `{k}` ({}) has no effect in V2 and was removed. Set it on a model variant instead.",fmt(&v))),
            "name" => ctx.warn(&format!("{path}.name"),"agent-name-ignored","Agent `name` inside JSON config is ignored by V2 and was removed."),
            _ => put(&mut out,&k,v),
        }
    }
    if primary && !has(&out, "mode") {
        put(&mut out, "mode", json!("primary"));
        notes.push("mode map → primary agent");
    }
    if !notes.is_empty() {
        ctx.change(path, "agents", &unique(&notes));
    }
    out
}
fn agents(cfg: &mut Value, ctx: &mut Ctx) {
    if let Some(agents) = cfg.get_mut("agents").and_then(Value::as_object_mut) {
        ordered_values_mut(agents, |name, agent| {
            *agent = convert_agent(
                std::mem::take(agent),
                ctx,
                &format!("agents.{name}"),
                false,
                false,
            );
        });
    }
    let ha = has(cfg, "agent");
    let hm = has(cfg, "mode");
    if !ha && !hm {
        return;
    }
    let mut converted = empty();
    if hm {
        if cfg["mode"].is_object() {
            for (name, a) in into_entries(std::mem::take(&mut cfg["mode"])) {
                let n = convert_agent(a, ctx, &format!("mode.{name}"), true, true);
                put(&mut converted, &name, n);
            }
        } else {
            ctx.warn(
                "mode",
                "invalid",
                "Expected a map of agents; it was removed.",
            );
        }
    }
    if ha {
        if cfg["agent"].is_object() {
            for (name, a) in into_entries(std::mem::take(&mut cfg["agent"])) {
                let n = convert_agent(a, ctx, &format!("agent.{name}"), true, false);
                if converted[&name].is_object() && n.is_object() {
                    let mut prev = converted[&name].clone();
                    for (k, v) in entries(&n) {
                        put(&mut prev, &k, v);
                    }
                    put(&mut converted, &name, prev);
                } else {
                    put(&mut converted, &name, n);
                }
            }
        } else {
            ctx.warn(
                "agent",
                "invalid",
                "Expected a map of agents; it was removed.",
            );
        }
    }
    let source = if ha { "agent" } else { "mode" };
    if ha && hm {
        remove(cfg, "mode");
    }
    rekey(cfg, source, "agents", converted, |a, b| {
        merge_alias(ctx, "agents", a, b, "agents")
    });
    ctx.change(
        source,
        "agents",
        &format!(
            "Renamed `{source}` → `agents`{}",
            if ha && hm {
                " (merged with the deprecated `mode` map)"
            } else {
                ""
            }
        ),
    );
}
fn convert_command(a: &Value, ctx: &mut Ctx, path: &str, legacy: bool) -> Value {
    if !a.is_object() {
        return a.clone();
    }
    let name = path.split_once('.').map(|x| x.1).unwrap_or(path);
    let mut out = empty();
    let mut notes = vec![];
    for (k, v) in entries(a) {
        match k.as_str() {
            "subtask" => {
                if !has(a, "subagent") {
                    put(&mut out, "subagent", v);
                }
                notes.push("subtask → subagent");
            }
            "subagent" => {
                let n = ctx.choose(&p(&["commands", name, &k]), a.get("subtask"), &v, path);
                put(&mut out, &k, n);
            }
            "model" => {
                let m = if legacy { modelref(&v) } else { v.clone() };
                let n = variant(&m, &a["variant"]);
                if n != v {
                    notes.push("model + variant → model#variant");
                }
                put(&mut out, &k, n);
            }
            "variant" => {
                if !has(a, "model") {
                    ctx.warn(
                        &format!("{path}.variant"),
                        "variant-without-model",
                        "`variant` has no `model` to join and was removed.",
                    );
                }
            }
            _ => put(&mut out, &k, v),
        }
    }
    if !notes.is_empty() {
        ctx.change(path, "commands", &unique(&notes));
    }
    out
}
fn commands(cfg: &mut Value, ctx: &mut Ctx) {
    if cfg["commands"].is_object() {
        let mut out = empty();
        for (name, a) in entries(&cfg["commands"]) {
            let n = convert_command(&a, ctx, &format!("commands.{name}"), false);
            put(&mut out, &name, n);
        }
        put(cfg, "commands", out);
    }
    if !has(cfg, "command") {
        return;
    }
    if !cfg["command"].is_object() {
        ctx.warn(
            "command",
            "invalid",
            "Expected a map of commands; it was removed.",
        );
        remove(cfg, "command");
        return;
    }
    let mut out = empty();
    for (name, a) in entries(&cfg["command"]) {
        let n = convert_command(&a, ctx, &format!("command.{name}"), true);
        put(&mut out, &name, n);
    }
    rekey(cfg, "command", "commands", out, |a, b| {
        merge_alias(ctx, "commands", a, b, "commands")
    });
    ctx.change("command", "commands", "Renamed `command` → `commands`");
}
fn convert_server(s: &Value, ctx: &mut Ctx, name: &str, legacy: bool) -> Value {
    let path = if legacy {
        format!("mcp.{name}")
    } else {
        format!("mcp.servers.{name}")
    };
    let target = p(&["mcp", "servers", name]);
    if !s.is_object() {
        if legacy {
            ctx.warn(
                &path,
                "mcp-invalid",
                "Expected a server object; the entry was removed.",
            );
            return Value::Null;
        }
        return s.clone();
    }
    if !s["type"].is_string() {
        if legacy {
            ctx.warn(&path,"mcp-untyped-entry","An entry without `type` (for example an enabled-only override) is ignored by V2 and was removed.");
            return Value::Null;
        }
        return s.clone();
    }
    fn oauth(k: &str) -> Option<&'static str> {
        match k {
            "clientId" => Some("client_id"),
            "clientSecret" => Some("client_secret"),
            "callbackPort" => Some("callback_port"),
            "redirectUri" => Some("redirect_uri"),
            _ => None,
        }
    }
    let mut out = empty();
    for (k, v) in entries(s) {
        match k.as_str() {
            "enabled" => {
                if v == false && !has(s, "disabled") {
                    put(&mut out, "disabled", json!(true));
                }
            }
            "disabled" => {
                let inv = s["enabled"].as_bool().map(|b| json!(!b));
                let n = ctx.choose(&child(&target, &k), inv.as_ref(), &v, &path);
                put(&mut out, &k, n);
            }
            "timeout" => {
                let n = if v.is_number() {
                    json!({"catalog":v,"execution":v})
                } else {
                    v
                };
                put(&mut out, &k, n);
            }
            "oauth" if v.is_object() => {
                let mut o = empty();
                for (key, val) in entries(&v) {
                    if let Some(c) = oauth(&key) {
                        if !has(&v, c) {
                            put(&mut o, c, val);
                        }
                    } else {
                        let alias = ["clientId", "clientSecret", "callbackPort", "redirectUri"]
                            .into_iter()
                            .find(|a| oauth(a) == Some(key.as_str()));
                        let n = if let Some(a) = alias {
                            ctx.choose(
                                &child(&child(&target, "oauth"), &key),
                                v.get(a),
                                &val,
                                &path,
                            )
                        } else {
                            val
                        };
                        put(&mut o, &key, n);
                    }
                }
                put(&mut out, &k, o);
            }
            _ => put(&mut out, &k, v),
        }
    }
    if legacy {
        ctx.change(&path, "mcp", &format!("Moved to `mcp.servers.{name}`"));
    } else {
        ctx.change(&path, "mcp", "Converted legacy MCP server fields.");
    }
    out
}
fn mcp(cfg: &mut Value, ctx: &mut Ctx) {
    if has(cfg, "mcp") && !cfg["mcp"].is_object() {
        ctx.warn(
            "mcp",
            "invalid",
            "Expected an object; it was left unchanged.",
        );
        return;
    }
    let legacy_timeout = cfg["experimental"]
        .get("mcp_timeout")
        .filter(|v| v.is_number())
        .cloned();
    if !has(cfg, "mcp") && legacy_timeout.is_none() {
        return;
    }
    let src = cfg["mcp"].clone();
    let mut timeout: Option<Value> = None;
    let mut servers = empty();
    let mut old = empty();
    let mut saw = false;
    for (key, v) in entries(&src) {
        if key == "servers" && v.is_object() && !v["type"].is_string() {
            let mut n = empty();
            for (name, s) in entries(&v) {
                let mixed = s.is_object()
                    && s["type"].is_string()
                    && (has(&s, "enabled")
                        || s["timeout"].is_number()
                        || entries(&s["oauth"]).iter().any(|(k, _)| {
                            matches!(
                                k.as_str(),
                                "clientId" | "clientSecret" | "callbackPort" | "redirectUri"
                            )
                        }));
                if mixed {
                    saw = true;
                    let c = convert_server(&s, ctx, &name, false);
                    put(&mut n, &name, c);
                } else {
                    put(&mut n, &name, s);
                }
            }
            servers = n;
        } else if key == "timeout" && v.is_object() && !v["type"].is_string() {
            timeout = Some(v);
        } else {
            saw = true;
            let n = convert_server(&v, ctx, &key, true);
            if !n.is_null() {
                put(&mut old, &key, n);
            }
        }
    }
    if !saw && legacy_timeout.is_none() {
        return;
    }
    if let Some(t) = legacy_timeout {
        remove(&mut cfg["experimental"], "mcp_timeout");
        let defaults = json!({"catalog":t,"execution":t});
        let merged = ctx.merge(
            &p(&["mcp", "timeout"]),
            &defaults,
            &timeout.unwrap_or_else(empty),
            "merge",
        );
        let mut n = defaults;
        for (k, v) in entries(&merged) {
            put(&mut n, &k, v);
        }
        timeout = Some(n);
        ctx.change(
            "experimental.mcp_timeout",
            "mcp",
            "Moved to the default `mcp.timeout.catalog` and `mcp.timeout.execution`",
        );
    }
    let mut merged = empty();
    for (name, native) in entries(&servers) {
        let n = if has(&old, &name) {
            let legacy = &old[&name];
            let path = format!("mcp.servers.{name}");
            let target = p(&["mcp", "servers", &name]);
            let mut effective = legacy.clone();
            if legacy.is_object()
                && native.is_object()
                && src[&name]["enabled"] == true
                && !has(legacy, "disabled")
                && has(&native, "disabled")
            {
                put(&mut effective, "disabled", json!(false));
            }
            if legacy.is_object()
                && native.is_object()
                && native["type"].is_string()
                && legacy["type"] != native["type"]
            {
                ctx.warn(
                    &path,
                    "mcp-type-conflict",
                    "Kept the native transport and did not copy transport-specific fields from V1.",
                );
                let mut shared = empty();
                for (k, v) in entries(&effective) {
                    if matches!(k.as_str(), "timeout" | "disabled") {
                        put(&mut shared, &k, v);
                    }
                }
                ctx.merge(&target, &shared, &native, "merge")
            } else {
                ctx.warn(
                    &path,
                    "v1-v2-conflict",
                    "Defined in both V1 and V2; missing fields are filled from V1.",
                );
                ctx.merge(&target, &effective, &native, "merge")
            }
        } else {
            native
        };
        put(&mut merged, &name, n);
    }
    for (k, v) in entries(&old) {
        if !has(&merged, &k) {
            put(&mut merged, &k, v);
        }
    }
    let mut next = empty();
    if let Some(t) = timeout {
        put(&mut next, "timeout", t);
    }
    if !entries(&merged).is_empty() || has(&src, "servers") {
        put(&mut next, "servers", merged);
    }
    put(cfg, "mcp", next);
}
fn fill_list(
    legacy: &[Value],
    native: &[Value],
    id: impl Fn(&Value) -> Option<String>,
    mut merge: impl FnMut(&Value, &Value, Option<&str>) -> Value,
) -> Vec<Value> {
    let mut missing: Vec<(Option<String>, Value)> = vec![];
    for v in legacy {
        let key = id(v);
        if let Some(i) = key
            .as_ref()
            .and_then(|k| missing.iter().position(|(a, _)| a.as_ref() == Some(k)))
        {
            let n = merge(&missing[i].1, v, None);
            missing[i].1 = n;
        } else {
            missing.push((key, v.clone()));
        }
    }
    let mut out = native.to_vec();
    for i in (0..native.len()).rev() {
        let Some(k) = id(&native[i]) else { continue };
        if let Some(j) = missing.iter().position(|(key, _)| key.as_ref() == Some(&k)) {
            out[i] = merge(&missing[j].1, &native[i], Some(&k));
            missing.remove(j);
        }
    }
    out.extend(missing.into_iter().map(|(_, v)| v));
    out
}
fn convert_cost(v: &Value, ctx: &mut Ctx, target: &[String], path: &str) -> Value {
    if !v.is_object() || !(has(v, "cache_read") || has(v, "cache_write")) {
        return v.clone();
    }
    let mut legacy = empty();
    if let Some(x) = v.get("cache_read") {
        put(&mut legacy, "read", x.clone());
    }
    if let Some(x) = v.get("cache_write") {
        put(&mut legacy, "write", x.clone());
    }
    let first = entries(v)
        .into_iter()
        .find(|(k, _)| matches!(k.as_str(), "cache_read" | "cache_write"))
        .map(|x| x.0);
    let mut out = empty();
    for (k, x) in entries(v) {
        match k.as_str() {
            "cache" => {
                let n = ctx.merge(&child(target, &k), &legacy, &x, path);
                put(&mut out, &k, n);
            }
            "cache_read" | "cache_write" => {
                if first.as_ref() == Some(&k) && !has(v, "cache") {
                    put(&mut out, "cache", legacy.clone());
                }
            }
            _ => put(&mut out, &k, x),
        }
    }
    out
}
fn variants(v: &Value, ctx: &mut Ctx, path: &str) -> Value {
    if !v.is_object() {
        return v.clone();
    }
    let mut out = vec![];
    for (id, mut raw) in entries(v) {
        if !raw.is_object() {
            ctx.warn(
                &format!("{path}.{id}"),
                "variant-invalid",
                "Expected an options object; the variant was removed.",
            );
            continue;
        }
        if raw["disabled"] == true {
            ctx.warn(&format!("{path}.{id}"),"variant-disabled","A disabled variant has no V2 equivalent; the entry was removed. Check that the variant is not still offered by the model catalog.");
            continue;
        }
        remove(&mut raw, "disabled");
        let mut n = json!({"id":id});
        if !entries(&raw).is_empty() {
            put(&mut n, "settings", raw);
        }
        out.push(n);
    }
    json!(out)
}
fn model(v: &Value, ctx: &mut Ctx, path: &str, target: &[String]) -> Value {
    if !v.is_object() {
        return v.clone();
    }
    let mut caps = empty();
    if let Some(x) = v.get("tool_call") {
        put(&mut caps, "tools", x.clone());
    }
    if v["modalities"].is_object() {
        for k in ["input", "output"] {
            if let Some(x) = v["modalities"].get(k) {
                put(&mut caps, k, x.clone());
            }
        }
    }
    let mut out = empty();
    let mut notes = vec![];
    let mut capdone = false;
    for (k, x) in entries(v) {
        let t = child(target, &k);
        match k.as_str() {
            "id" | "release_date" => {
                let to = if k == "id" { "modelID" } else { "releaseDate" };
                if !has(v, to) {
                    put(&mut out, to, x);
                }
                notes.push(if k == "id" {
                    "id → modelID"
                } else {
                    "release_date → releaseDate"
                });
            }
            "modelID" | "releaseDate" | "disabled" => {
                let legacy = match k.as_str() {
                    "modelID" => v.get("id").cloned(),
                    "releaseDate" => v.get("release_date").cloned(),
                    _ => {
                        if v["status"] == "deprecated" {
                            Some(json!(true))
                        } else {
                            None
                        }
                    }
                };
                let n = ctx.choose(&t, legacy.as_ref(), &x, path);
                put(&mut out, &k, n);
            }
            "tool_call" | "modalities" => {
                if !capdone {
                    if !entries(&caps).is_empty() && !has(v, "capabilities") {
                        put(&mut out, "capabilities", caps.clone());
                    }
                    capdone = true;
                    notes.push("tool_call/modalities → capabilities");
                }
            }
            "capabilities" => {
                let n = ctx.merge(&t, &caps, &x, path);
                put(&mut out, &k, n);
            }
            "status" => {
                if x == "deprecated" {
                    if !has(v, "disabled") {
                        put(&mut out, "disabled", json!(true));
                    }
                    notes.push("status: deprecated → disabled");
                } else {
                    ctx.warn(
                        &format!("{path}.status"),
                        "model-field-ignored",
                        &format!("`status: {}` is ignored by V2 and was removed.", fmt(&x)),
                    );
                }
            }
            "cost" => {
                let n = convert_cost(&x, ctx, &t, path);
                if n != x {
                    notes.push("cost.cache_* → cost.cache");
                }
                put(&mut out, &k, n);
            }
            "options" => {
                if !has(v, "settings") {
                    put(&mut out, "settings", x);
                }
                notes.push("options → settings");
            }
            "settings" => {
                let n = if let Some(old) = v.get("options") {
                    ctx.merge(&t, old, &x, path)
                } else {
                    x
                };
                put(&mut out, &k, n);
            }
            "variants" => {
                let n = variants(&x, ctx, &format!("{path}.variants"));
                if x.is_object() {
                    notes.push("variants → array");
                }
                put(&mut out, &k, n);
            }
            "attachment" | "reasoning" | "temperature" | "experimental" => ctx.warn(
                &format!("{path}.{k}"),
                "model-field-ignored",
                &format!("Model `{k}` is ignored by V2 and was removed."),
            ),
            "interleaved" if x.is_boolean() => ctx.warn(
                &format!("{path}.interleaved"),
                "model-field-ignored",
                "A boolean `interleaved` is ignored by V2 and was removed.",
            ),
            "provider" => {
                ctx.warn(&format!("{path}.provider"),"model-provider-override","A per-model `provider` override (npm/api) has no documented V2 mapping and was copied unchanged. Review it manually.");
                put(&mut out, &k, x);
            }
            _ => put(&mut out, &k, x),
        }
    }
    if !notes.is_empty() {
        ctx.change(path, "providers", &unique(&notes));
    }
    out
}
fn package(v: &Value, ctx: &mut Ctx, path: &str) -> Value {
    let Some(s) = v.as_str() else {
        return v.clone();
    };
    if s.starts_with("aisdk:") {
        return v.clone();
    }
    if s.starts_with("@ai-sdk/") || s.contains("ai-sdk-provider") {
        return json!(format!("aisdk:{s}"));
    }
    ctx.warn(path,"provider-package-unknown",&format!("`{s}` is not a recognizable AI SDK package, so it was copied without the `aisdk:` prefix. Verify the runtime package for V2."));
    v.clone()
}
fn merge_provider(ctx: &mut Ctx, path: &[String], a: &Value, b: &Value) -> Value {
    if !a.is_object() || !b.is_object() {
        return ctx.choose(path, Some(a), b, "merge");
    }
    let mut out = empty();
    for (k, v) in entries(b) {
        let n = if let Some(old) = a.get(&k) {
            if k == "models" && old.is_object() && v.is_object() {
                let mut models = empty();
                for (id, m) in entries(&v) {
                    let target = child(&child(path, "models"), &id);
                    let n = if let Some(legacy) = old.get(&id) {
                        merge_model(ctx, &target, legacy, &m)
                    } else {
                        m
                    };
                    put(&mut models, &id, n);
                }
                for (id, m) in entries(old) {
                    if !has(&models, &id) {
                        put(&mut models, &id, m);
                    }
                }
                models
            } else {
                ctx.merge(&child(path, &k), old, &v, "merge")
            }
        } else {
            v
        };
        put(&mut out, &k, n);
    }
    for (k, v) in entries(a) {
        if !has(b, &k) {
            put(&mut out, &k, v);
        }
    }
    out
}
fn merge_model(ctx: &mut Ctx, path: &[String], a: &Value, b: &Value) -> Value {
    if !a.is_object() || !b.is_object() {
        return ctx.choose(path, Some(a), b, "merge");
    }
    let mut out = empty();
    for (k, v) in entries(b) {
        let n = if let Some(old) = a.get(&k) {
            if k == "variants" && old.is_array() && v.is_array() {
                json!(fill_list(
                    old.as_array().unwrap(),
                    v.as_array().unwrap(),
                    |x| x["id"].as_str().map(str::to_owned),
                    |x, y, id| if let Some(id) = id {
                        ctx.merge(&child(&child(path, "variants"), id), x, y, "merge")
                    } else {
                        fill_missing(x, y)
                    }
                ))
            } else {
                ctx.merge(&child(path, &k), old, &v, "merge")
            }
        } else {
            v
        };
        put(&mut out, &k, n);
    }
    for (k, v) in entries(a) {
        if !has(b, &k) {
            put(&mut out, &k, v);
        }
    }
    out
}
fn provider(v: &Value, ctx: &mut Ctx, path: &str, target: &[String]) -> Value {
    if !v.is_object() {
        return v.clone();
    }
    let mut settings = empty();
    let mut headers = None;
    let mut compatibility = None;
    if v["api"].is_string() {
        put(&mut settings, "baseURL", v["api"].clone());
    }
    for (k, x) in entries(&v["options"]) {
        if k == "headers" && x.is_object() {
            headers = Some(x);
        } else if k == "setCacheKey" {
            compatibility = Some(json!({"supportsPromptCacheKey":x}));
        } else {
            put(&mut settings, &k, x);
        }
    }
    let mut out = empty();
    let mut notes = vec![];
    let mut request_done = false;
    for (k, x) in entries(v) {
        let t = child(target, &k);
        match k.as_str() {
            "npm" => {
                if !has(v, "package") {
                    let n = package(&x, ctx, &format!("{path}.npm"));
                    put(&mut out, "package", n);
                }
                notes.push("npm → package");
            }
            "package" => {
                let old = v
                    .get("npm")
                    .map(|n| package(n, ctx, &format!("{path}.npm")));
                let n = ctx.choose(&t, old.as_ref(), &x, path);
                put(&mut out, &k, n);
            }
            "api" | "options" => {
                if !request_done {
                    if !entries(&settings).is_empty() && !has(v, "settings") {
                        put(&mut out, "settings", settings.clone());
                    }
                    if let Some(h) = &headers {
                        if !has(v, "headers") {
                            put(&mut out, "headers", h.clone());
                        }
                    }
                    if let Some(c) = &compatibility {
                        if !has(v, "compatibility") {
                            put(&mut out, "compatibility", c.clone());
                        }
                    }
                    request_done = true;
                    notes.push(if k == "api" {
                        "api → settings.baseURL"
                    } else {
                        "options → settings/headers/compatibility"
                    });
                }
            }
            "settings" | "headers" | "compatibility" => {
                let old = match k.as_str() {
                    "settings" => Some(&settings),
                    "headers" => headers.as_ref(),
                    _ => compatibility.as_ref(),
                };
                let n = old.map(|o| ctx.merge(&t, o, &x, path)).unwrap_or(x);
                put(&mut out, &k, n);
            }
            "models" if x.is_object() => {
                let mut models = empty();
                for (id, m) in entries(&x) {
                    let n = model(&m, ctx, &format!("{path}.models.{id}"), &child(&t, &id));
                    put(&mut models, &id, n);
                }
                put(&mut out, &k, models);
            }
            "id" | "whitelist" | "blacklist" => ctx.warn(
                &format!("{path}.{k}"),
                "provider-field-ignored",
                &format!("Provider `{k}` is ignored by V2 and was removed."),
            ),
            _ => put(&mut out, &k, x),
        }
    }
    if !notes.is_empty() {
        ctx.change(path, "providers", &unique(&notes));
    }
    out
}
fn providers(cfg: &mut Value, ctx: &mut Ctx) {
    if cfg["providers"].is_object() {
        let mut out = empty();
        for (id, v) in entries(&cfg["providers"]) {
            let n = provider(&v, ctx, &format!("providers.{id}"), &p(&["providers", &id]));
            put(&mut out, &id, n);
        }
        put(cfg, "providers", out);
    }
    if !has(cfg, "provider") {
        return;
    }
    if !cfg["provider"].is_object() {
        ctx.warn(
            "provider",
            "invalid",
            "Expected a map of providers; it was left unchanged.",
        );
        return;
    }
    let mut out = empty();
    for (id, v) in entries(&cfg["provider"]) {
        let canonical = canon(&id);
        let mut target = id.clone();
        if canonical != id {
            if has(&cfg["provider"], canonical) {
                ctx.warn(&format!("provider.{id}"),"provider-id-collision",&format!("`{id}` maps to `{canonical}`, which is also defined; the legacy ID was kept. Merge them manually."));
            } else {
                target = canonical.into();
                ctx.change(
                    &format!("provider.{id}"),
                    "providers",
                    &format!("Provider ID `{id}` → `{canonical}`"),
                );
            }
        }
        let n = provider(
            &v,
            ctx,
            &format!("provider.{id}"),
            &p(&["providers", &target]),
        );
        put(&mut out, &target, n);
    }
    rekey(cfg, "provider", "providers", out, |a, b| {
        merge_alias(ctx, "providers", a, b, "providers")
    });
    ctx.change("provider", "providers", "Renamed `provider` → `providers`");
}
fn renames(cfg: &mut Value, ctx: &mut Ctx) {
    for (from, to) in [
        ("snapshot", "snapshots"),
        ("attachment", "media"),
        ("reference", "references"),
    ] {
        if !has(cfg, from) {
            continue;
        }
        let v = cfg[from].clone();
        rekey(cfg, from, to, v, |a, b| {
            ctx.merge(&p(&[to]), &a, &b, "merge")
        });
        ctx.change(from, to, &format!("Renamed `{from}` → `{to}`"));
    }
}
fn local_script(s: &str) -> Option<&str> {
    if !(s.starts_with("./")
        || s.starts_with("../")
        || s.starts_with('/')
        || s.starts_with("~/")
        || s.starts_with("file:"))
    {
        return None;
    }
    let (base, ext) = s.rsplit_once('.')?;
    if matches!(
        ext,
        "js" | "ts"
            | "jsx"
            | "tsx"
            | "mjs"
            | "mts"
            | "cjs"
            | "cts"
            | "mjsx"
            | "mtsx"
            | "cjsx"
            | "ctsx"
    ) {
        Some(base)
    } else {
        None
    }
}
fn plugins(cfg: &mut Value, ctx: &mut Ctx) {
    if !has(cfg, "plugin") {
        return;
    }
    let Some(a) = cfg["plugin"].as_array() else {
        ctx.warn(
            "plugin",
            "invalid",
            "Expected an array; it was left unchanged.",
        );
        return;
    };
    let mut converted = vec![];
    for (i, e) in a.iter().enumerate() {
        if let Some(arr) = e.as_array() {
            if let Some(s) = arr.first().and_then(Value::as_str) {
                let mut pkg = s.to_owned();
                if let Some(base) = local_script(s) {
                    pkg = base.into();
                    ctx.warn(&format!("plugin[{i}]"),"plugin-local-directory",&format!("Local plugins are directories in V2. Move the ported plugin to `{pkg}/index.ts`."));
                }
                converted.push(if arr.len() > 1 {
                    json!({"package":pkg,"options":arr[1]})
                } else {
                    json!(pkg)
                });
                continue;
            }
        }
        converted.push(e.clone());
    }
    let id = |v: &Value| {
        v.as_str()
            .or_else(|| v["package"].as_str())
            .map(str::to_owned)
    };
    rekey(cfg, "plugin", "plugins", json!(converted), |_, existing| {
        if let Some(a) = existing.as_array() {
            json!(fill_list(&converted, a, id, |legacy, native, name| {
                if native.is_string() && legacy.is_object() {
                    return legacy.clone();
                }
                if let Some(name) = name {
                    ctx.merge(&p(&["plugins", name]), legacy, native, "merge")
                } else {
                    fill_missing(legacy, native)
                }
            }))
        } else {
            json!(converted)
        }
    });
    ctx.change("plugin", "plugins", "Renamed `plugin` → `plugins`");
    if !converted.is_empty() {
        ctx.warn("plugin","plugins-must-be-ported","V1 plugin implementations do not run in V2. Renaming the entry is not enough: port each plugin with the official plugin migration guide.");
    }
}
fn compaction(cfg: &mut Value, ctx: &mut Ctx) {
    let c = cfg["compaction"].clone();
    if !c.is_object()
        || !["preserve_recent_tokens", "reserved", "tail_turns", "prune"]
            .iter()
            .any(|k| has(&c, k))
    {
        return;
    }
    let mut out = empty();
    for (k, v) in entries(&c) {
        match k.as_str() {
            "preserve_recent_tokens" => {if !has(&c,"keep") {put(&mut out,"keep",json!({"tokens":v}));}ctx.change("compaction.preserve_recent_tokens","compaction","Moved to `compaction.keep.tokens`");}
            "keep" => {let n=if has(&c,"preserve_recent_tokens") {ctx.merge(&p(&["compaction","keep"]),&json!({"tokens":c["preserve_recent_tokens"]}),&v,"merge")} else {v};put(&mut out,&k,n);}
            "reserved" => {if !has(&c,"buffer") {put(&mut out,"buffer",v);}ctx.change("compaction.reserved","compaction","Renamed to `compaction.buffer`");}
            "buffer" => {let n=ctx.choose(&p(&["compaction","buffer"]),c.get("reserved"),&v,"merge");put(&mut out,&k,n);}
            "tail_turns"|"prune" => ctx.warn(&format!("compaction.{k}"),"compaction-field-removed",&format!("`compaction.{k}` has no V2 equivalent and was removed. V2 retains recent context by token budget (`compaction.keep.tokens`).")),
            _=>put(&mut out,&k,v),
        }
    }
    put(cfg, "compaction", out);
}
fn jsstr(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Object(_) => "[object Object]".into(),
        Value::Array(a) => a
            .iter()
            .map(|x| if x.is_null() { String::new() } else { jsstr(x) })
            .collect::<Vec<_>>()
            .join(","),
        _ => fmt(v),
    }
}
fn top(cfg: &mut Value, ctx: &mut Ctx) {
    if has(cfg, "autoshare") {
        let auto = cfg["autoshare"] == true;
        if has(cfg, "share") && cfg["autoshare"].is_boolean() {
            rekey(
                cfg,
                "autoshare",
                "share",
                json!(if auto { "auto" } else { "manual" }),
                |a, b| ctx.choose(&p(&["share"]), Some(&a), &b, "merge"),
            );
        } else if !has(cfg, "share") && auto {
            rekey(cfg, "autoshare", "share", json!("auto"), |_, b| b);
        } else {
            remove(cfg, "autoshare");
        }
        ctx.change(
            "autoshare",
            "share",
            if auto {
                "`autoshare: true` → `share: \"auto\"`"
            } else {
                "Removed `autoshare` (the default is manual sharing)"
            },
        );
    }
    if has(cfg, "autoupdate") {
        let v = cfg["autoupdate"].clone();
        let mapped = match &v {
            Value::Bool(false) => Some("disable"),
            Value::Bool(true) => Some("auto"),
            Value::String(s) if s == "notify" => Some("notify"),
            _ => None,
        };
        if let Some(m) = mapped {
            rekey(cfg, "autoupdate", "update", json!(m), |a, b| {
                ctx.choose(&p(&["update"]), Some(&a), &b, "merge")
            });
            ctx.change(
                "autoupdate",
                "update",
                &format!("`autoupdate: {}` → `update: \"{m}\"`", fmt(&v)),
            );
        } else {
            ctx.warn(
                "autoupdate",
                "invalid",
                "Unrecognized value; it was left unchanged.",
            );
        }
    }
    if has(cfg, "logLevel") {
        ctx.warn(
            "logLevel",
            "removed-field",
            &format!(
                "`logLevel` is ignored by V2. Start OpenCode with OPENCODE_LOG_LEVEL={} instead.",
                jsstr(&cfg["logLevel"])
            ),
        );
        remove(cfg, "logLevel");
    }
    if has(cfg, "server") {
        ctx.warn("server","removed-field","`server` is ignored by V2 (the server API is a breaking change). Use the V2 service and explicit server options; the previous values were removed.");
        remove(cfg, "server");
    }
    if has(cfg, "subagent_depth") {
        let mut exp = if cfg["experimental"].is_object() {
            cfg["experimental"].clone()
        } else {
            empty()
        };
        let n = if has(&exp, "subagent_depth") {
            ctx.choose(
                &p(&["experimental", "subagent_depth"]),
                cfg.get("subagent_depth"),
                &exp["subagent_depth"],
                "merge",
            )
        } else {
            cfg["subagent_depth"].clone()
        };
        put(&mut exp, "subagent_depth", n);
        put(cfg, "experimental", exp);
        remove(cfg, "subagent_depth");
        ctx.change(
            "subagent_depth",
            "experimental",
            "Moved to `experimental.subagent_depth`",
        );
    }
    if has(cfg, "small_model") {
        if cfg["small_model"].is_string() {
            let mut a = if cfg["agents"].is_object() {
                cfg["agents"].clone()
            } else {
                empty()
            };
            let mut title = if a["title"].is_object() {
                a["title"].clone()
            } else {
                empty()
            };
            let legacy = modelref(&cfg["small_model"]);
            let n = if has(&title, "model") {
                ctx.choose(
                    &p(&["agents", "title", "model"]),
                    Some(&legacy),
                    &title["model"],
                    "small_model",
                )
            } else {
                legacy
            };
            put(&mut title, "model", n);
            put(&mut a, "title", title);
            rekey(cfg, "small_model", "agents", a, |conv, existing| {
                let mut n = if existing.is_object() {
                    existing
                } else {
                    empty()
                };
                for (k, v) in entries(&conv) {
                    put(&mut n, &k, v);
                }
                n
            });
            ctx.change("small_model", "agents", "Moved to `agents.title.model`");
        } else {
            ctx.warn(
                "small_model",
                "invalid",
                "Expected a model reference string; it was left unchanged.",
            );
        }
    }
    if cfg["model"].is_string() {
        let n = modelref(&cfg["model"]);
        if n != cfg["model"] {
            ctx.change(
                "model",
                "providers",
                &format!("Provider ID updated: `{}`", jsstr(&n)),
            );
            put(cfg, "model", n);
        }
    }
    for k in ["enabled_providers", "disabled_providers"] {
        if let Some(a) = cfg[k].as_array() {
            let n: Vec<_> = a
                .iter()
                .map(|v| {
                    v.as_str()
                        .map(|s| json!(canon(s)))
                        .unwrap_or_else(|| v.clone())
                })
                .collect();
            if n != *a {
                put(cfg, k, json!(n));
                ctx.change(
                    k,
                    "providers",
                    "Legacy provider IDs replaced with their canonical V2 IDs",
                );
            }
        }
    }
}
fn clean(cfg: &mut Value, ctx: &mut Ctx) {
    if !cfg["experimental"].is_object() {
        return;
    }
    for k in [
        "batch_tool",
        "openTelemetry",
        "primary_tools",
        "continue_loop_on_deny",
    ] {
        if has(&cfg["experimental"], k) {
            ctx.warn(
                &format!("experimental.{k}"),
                "removed-field",
                &format!("`experimental.{k}` is ignored by V2 and was removed."),
            );
            remove(&mut cfg["experimental"], k);
        }
    }
    if entries(&cfg["experimental"]).is_empty() {
        remove(cfg, "experimental");
    }
}
fn info(cfg: &Value, ctx: &mut Ctx) {
    let keys: Vec<_> = ["theme", "keybinds", "tui", "layout"]
        .into_iter()
        .filter(|k| has(cfg, k))
        .collect();
    if !keys.is_empty() {
        ctx.info(&keys.join(", "),"terminal-settings","Terminal client settings now live in the global `~/.config/opencode/cli.json`. V2 imports your global `tui.json` automatically on first run; these keys were left untouched here.");
    }
    if has(cfg, "lsp") && cfg["lsp"] != false {
        ctx.info("lsp","lsp-not-run","V2 preserves `lsp` but does not run language servers, expose LSP tools or produce diagnostics.");
    }
    if cfg["enabled_providers"].is_array() || cfg["disabled_providers"].is_array() {
        ctx.info("enabled_providers","provider-filters","Provider filters keep working in V1 syntax; V2 normalizes them into policies automatically.");
    }
}
fn convert<'a>(mut cfg: Value, opts: &'a Value, choices: Option<&'a Value>) -> (Value, Ctx<'a>) {
    let mut ctx = Ctx::new(opts, choices);
    renames(&mut cfg, &mut ctx);
    top_permissions(&mut cfg, &mut ctx);
    agents(&mut cfg, &mut ctx);
    commands(&mut cfg, &mut ctx);
    mcp(&mut cfg, &mut ctx);
    providers(&mut cfg, &mut ctx);
    if cfg["skills"].is_object() {
        let mut list = vec![];
        for k in ["paths", "urls"] {
            if let Some(a) = cfg["skills"][k].as_array() {
                list.extend(a.clone());
            }
        }
        put(&mut cfg, "skills", json!(list));
        ctx.change(
            "skills",
            "skills",
            "Combined `skills.paths` and `skills.urls` into one array",
        );
    }
    plugins(&mut cfg, &mut ctx);
    compaction(&mut cfg, &mut ctx);
    top(&mut cfg, &mut ctx);
    clean(&mut cfg, &mut ctx);
    (cfg, ctx)
}
fn preserve(cfg: &mut Value, ctx: &mut Ctx) {
    if ctx
        .options
        .get("keepExternalDirectoryAsk")
        .and_then(Value::as_bool)
        .unwrap_or(true)
    {
        let rules = cfg["permissions"].as_array().cloned().unwrap_or_default();
        let decided = rules.iter().any(|r| {
            valid_rule(r)
                && r["resource"] == "*"
                && (r["action"] == "external_directory" || r["action"] == "*")
        });
        if !decided {
            let mut next =
                vec![json!({"action":"external_directory","resource":"*","effect":"ask"})];
            next.extend(rules);
            put(cfg, "permissions", json!(next));
            ctx.change("permissions","preserve-behavior","Added an `external_directory: ask` rule. V1 asked before leaving the project; V2 allows it by default.");
        }
    }
    if ctx.options["keepTodos"] == true {
        let mut exp = if cfg["experimental"].is_object() {
            cfg["experimental"].clone()
        } else {
            empty()
        };
        if !has(&exp, "todo") {
            put(&mut exp, "todo", json!(true));
            put(cfg, "experimental", exp);
            ctx.change(
                "experimental.todo",
                "preserve-behavior",
                "Set `experimental.todo: true`. Todos are on in V1 and off by default in V2.",
            );
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
enum Token {
    Open,
    Close,
    Array,
    EndArray,
    Comma,
    Colon,
    Str(Value),
    Lit(Value),
    Eof,
}
struct Parser<'a> {
    src: &'a str,
    pos: usize,
    start: usize,
    token: Token,
    errors: Vec<Value>,
    comments: bool,
    depth: usize,
}
impl<'a> Parser<'a> {
    fn err(&mut self, msg: &str) {
        let prefix = &self.src[..self.start.min(self.src.len())];
        let line = prefix.bytes().filter(|b| *b == b'\n').count() + 1;
        let col = prefix
            .rsplit('\n')
            .next()
            .unwrap_or("")
            .encode_utf16()
            .count()
            + 1;
        self.errors
            .push(json!({"message":msg,"line":line,"column":col}));
    }
    fn new(src: &'a str) -> Self {
        let mut s = Self {
            src,
            pos: 0,
            start: 0,
            token: Token::Eof,
            errors: vec![],
            comments: false,
            depth: 0,
        };
        s.scan();
        s
    }
    fn scan(&mut self) {
        let b = self.src.as_bytes();
        loop {
            while self.pos < b.len() && matches!(b[self.pos], b' ' | b'\t' | b'\r' | b'\n') {
                self.pos += 1;
            }
            self.start = self.pos;
            if self.pos == b.len() {
                self.token = Token::Eof;
                return;
            }
            let i = self.pos;
            self.pos += 1;
            self.token = match b[i] {
                b'{' => Token::Open,
                b'}' => Token::Close,
                b'[' => Token::Array,
                b']' => Token::EndArray,
                b',' => Token::Comma,
                b':' => Token::Colon,
                b'/' if self.pos < b.len() && b[self.pos] == b'/' => {
                    self.comments = true;
                    self.pos += 1;
                    while self.pos < b.len() && !matches!(b[self.pos], b'\r' | b'\n') {
                        self.pos += 1;
                    }
                    continue;
                }
                b'/' if self.pos < b.len() && b[self.pos] == b'*' => {
                    self.comments = true;
                    self.pos += 1;
                    if let Some(n) = self.src[self.pos..].find("*/") {
                        self.pos += n + 2;
                    } else {
                        self.pos = b.len();
                        self.err("UnexpectedEndOfComment");
                    }
                    continue;
                }
                b'"' => {
                    let mut escaped = false;
                    let mut closed = false;
                    while self.pos < b.len() {
                        let c = b[self.pos];
                        if !escaped && matches!(c, b'\r' | b'\n') {
                            break;
                        }
                        self.pos += 1;
                        if escaped {
                            escaped = false;
                        } else if c == b'\\' {
                            escaped = true;
                        } else if c == b'"' {
                            closed = true;
                            break;
                        }
                    }
                    let raw = &self.src[i..self.pos];
                    if !closed {
                        self.err("UnexpectedEndOfString");
                        Token::Str(json!(""))
                    } else if !raw.as_bytes()[1..raw.len() - 1]
                        .iter()
                        .any(|c| *c == b'\\' || *c < 0x20)
                    {
                        Token::Str(Value::String(raw[1..raw.len() - 1].to_owned()))
                    } else {
                        match serde_json::from_str::<Value>(raw).or_else(|original| {
                            unicode::repair_string(raw)
                                .and_then(|safe| serde_json::from_str::<Value>(&safe).ok())
                                .ok_or(original)
                        }) {
                            Ok(v) => Token::Str(v),
                            Err(e) => {
                                if e.to_string().contains("unicode") {
                                    self.err("InvalidUnicode");
                                } else {
                                    self.err("InvalidEscapeCharacter");
                                }
                                Token::Str(json!(""))
                            }
                        }
                    }
                }
                b'-' | b'0'..=b'9' => {
                    if b[i] == b'-' && (self.pos == b.len() || !b[self.pos].is_ascii_digit()) {
                        self.err("InvalidSymbol");
                        continue;
                    }
                    let digit = if b[i] == b'-' {
                        self.pos += 1;
                        b[self.pos - 1]
                    } else {
                        b[i]
                    };
                    if digit != b'0' {
                        while self.pos < b.len() && b[self.pos].is_ascii_digit() {
                            self.pos += 1;
                        }
                    }
                    let mut end = self.pos;
                    if self.pos < b.len() && b[self.pos] == b'.' {
                        self.pos += 1;
                        let start = self.pos;
                        while self.pos < b.len() && b[self.pos].is_ascii_digit() {
                            self.pos += 1;
                        }
                        if self.pos == start {
                            self.err("UnexpectedEndOfNumber");
                        } else {
                            end = self.pos;
                        }
                    }
                    if self.pos < b.len() && matches!(b[self.pos], b'e' | b'E') {
                        self.pos += 1;
                        if self.pos < b.len() && matches!(b[self.pos], b'+' | b'-') {
                            self.pos += 1;
                        }
                        let start = self.pos;
                        while self.pos < b.len() && b[self.pos].is_ascii_digit() {
                            self.pos += 1;
                        }
                        if self.pos == start {
                            self.err("UnexpectedEndOfNumber");
                        } else {
                            end = self.pos;
                        }
                    }
                    let raw = &self.src[i..end];
                    Token::Lit(serde_json::from_str::<Value>(raw).unwrap_or(Value::Null))
                }
                _ => {
                    if !b[i].is_ascii_alphabetic() && b[i] >= 128 {
                        self.pos = i + self.src[i..].chars().next().unwrap().len_utf8();
                    } else {
                        while self.pos < b.len()
                            && (b[self.pos].is_ascii_alphanumeric() || b[self.pos] == b'_')
                        {
                            self.pos += 1;
                        }
                    }
                    match &self.src[i..self.pos] {
                        "true" => Token::Lit(json!(true)),
                        "false" => Token::Lit(json!(false)),
                        "null" => Token::Lit(Value::Null),
                        _ => {
                            self.err("InvalidSymbol");
                            continue;
                        }
                    }
                }
            };
            return;
        }
    }
    fn skip_to(&mut self, close: &Token) {
        while self.token != Token::Eof && self.token != Token::Comma && &self.token != close {
            self.scan();
        }
    }
    fn value(&mut self) -> Option<Value> {
        if self.depth > 256 {
            self.err("ValueExpected");
            return None;
        }
        match self.token.clone() {
            Token::Str(v) | Token::Lit(v) => {
                self.scan();
                Some(v)
            }
            Token::Open => {
                self.depth += 1;
                self.scan();
                let mut out = empty();
                let mut comma = false;
                while self.token != Token::Close && self.token != Token::Eof {
                    if self.token == Token::Comma {
                        if !comma {
                            self.err("ValueExpected");
                        }
                        self.scan();
                        if self.token == Token::Close {
                            break;
                        }
                    } else if comma {
                        self.err("CommaExpected");
                    }
                    if let Token::Str(key) = self.token.clone() {
                        self.scan();
                        if self.token == Token::Colon {
                            self.scan();
                            if let Some(v) = self.value() {
                                put(&mut out, key.as_str().unwrap(), v);
                            } else {
                                self.err("ValueExpected");
                                self.skip_to(&Token::Close);
                            }
                        } else {
                            self.err("ColonExpected");
                            self.skip_to(&Token::Close);
                        }
                    } else {
                        self.err("PropertyNameExpected");
                        self.skip_to(&Token::Close);
                        self.err("ValueExpected");
                        self.skip_to(&Token::Close);
                    }
                    comma = true;
                }
                if self.token == Token::Close {
                    self.scan();
                } else {
                    self.err("CloseBraceExpected");
                }
                self.depth -= 1;
                Some(out)
            }
            Token::Array => {
                self.depth += 1;
                self.scan();
                let mut out = vec![];
                let mut comma = false;
                while self.token != Token::EndArray && self.token != Token::Eof {
                    if self.token == Token::Comma {
                        if !comma {
                            self.err("ValueExpected");
                        }
                        self.scan();
                        if self.token == Token::EndArray {
                            break;
                        }
                    } else if comma {
                        self.err("CommaExpected");
                    }
                    if let Some(v) = self.value() {
                        out.push(v);
                    } else {
                        self.err("ValueExpected");
                        self.skip_to(&Token::EndArray);
                    }
                    comma = true;
                }
                if self.token == Token::EndArray {
                    self.scan();
                } else {
                    self.err("CloseBracketExpected");
                }
                self.depth -= 1;
                Some(json!(out))
            }
            _ => None,
        }
    }
}

/// Convert a JSONC OpenCode configuration without touching the filesystem.
/// Choices are keyed by the conflict ID returned in the result.
pub fn migrate_config(text: &str, options: &Value, choices: &Value) -> Value {
    let source = text.strip_prefix('\u{feff}').unwrap_or(text);
    // Standard JSON needs no recovery or comment tracking. Keep the JSONC
    // parser for extensions and precise diagnostics on invalid input.
    let (parsed, comments) = match serde_json::from_str::<Value>(source) {
        Ok(value) => (Some(value), false),
        Err(_) => {
            let mut parser = Parser::new(source);
            let parsed = parser.value();
            if parsed.is_none() {
                parser.err("ValueExpected");
            } else if parser.token != Token::Eof {
                parser.err("EndOfFileExpected");
            }
            if !parser.errors.is_empty() {
                return json!({"ok":false,"errors":parser.errors});
            }
            (parsed, parser.comments)
        }
    };
    let Some(parsed) = parsed.filter(Value::is_object) else {
        return json!({"ok":false,"errors":[{"message":"The configuration root must be a JSON object.","line":1,"column":1}]});
    };
    let baseline = pretty(&parsed, source.len());
    let has_choices = choices.as_object().is_some_and(|map| !map.is_empty());
    // A source copy is needed only when an explicit choice can require replay.
    let replay_source = has_choices.then(|| parsed.clone());
    let (default_cfg, mut default_ctx) = convert(parsed, options, None);
    let mut selected = std::mem::take(&mut default_ctx.conflicts);
    let mut overrides = empty();
    if has_choices {
        for c in &mut selected {
            if choices
                .get(c["id"].as_str().unwrap())
                .and_then(Value::as_str)
                == Some("v1")
            {
                put(c, "selected", "v1".into());
                put(&mut overrides, c["id"].as_str().unwrap(), c["v1"].clone());
            }
        }
    }
    let (mut cfg, mut ctx) = if overrides.as_object().is_some_and(|m| !m.is_empty()) {
        convert(
            replay_source.expect("an override requires a source"),
            options,
            Some(&overrides),
        )
    } else {
        (default_cfg, default_ctx)
    };
    let mut output = pretty(&cfg, baseline.len());
    let migrated = output != baseline;
    if migrated {
        let before = ctx.changes.len();
        preserve(&mut cfg, &mut ctx);
        if ctx.changes.len() != before {
            output = pretty(&cfg, output.len() + 128);
        }
    }
    info(&cfg, &mut ctx);
    if migrated && comments {
        ctx.warn(
            "",
            "comments-dropped",
            "Comments are not preserved in the migrated file. Keep the original as a reference.",
        );
    }
    record([
        ("ok", true.into()),
        ("output", output.into()),
        ("baseline", baseline.into()),
        ("changes", Value::Array(ctx.changes)),
        ("notices", Value::Array(ctx.notices)),
        ("conflicts", Value::Array(selected)),
        ("alreadyCompatible", (!migrated).into()),
    ])
}

/// Migrate a browser/CLI request. For ordinary Unicode, return a JSON object.
/// If the result contains escaped standalone UTF-16 code units, return the
/// serialized JSON text as a string so the caller can parse it losslessly.
pub fn migrate_wire(text: &str, options: &Value, choices: &Value) -> Value {
    if !text.contains("\\u") {
        return migrate_config(text, options, choices);
    }
    unicode::with_codec(text, || {
        let result = migrate_config(text, options, choices);
        if !unicode::was_repaired() {
            return result;
        }
        let encoded = serde_json::to_string(&result).expect("serialize migration result");
        Value::String(unicode::restore_json(encoded))
    })
}
