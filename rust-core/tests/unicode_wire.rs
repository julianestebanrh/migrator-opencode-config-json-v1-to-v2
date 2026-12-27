use serde_json::{json, Value};
use std::io::Write;
use std::process::{Command, Stdio};

fn wire(text: &str, choices: Value) -> String {
    let mut process = Command::new(env!("CARGO_BIN_EXE_migrate-fixture"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let request = json!({"text":text,"options":{},"choices":choices});
    process
        .stdin
        .take()
        .unwrap()
        .write_all(request.to_string().as_bytes())
        .unwrap();
    let result = process.wait_with_output().unwrap();
    assert!(result.status.success());
    String::from_utf8(result.stdout).unwrap()
}

#[test]
fn preserves_unpaired_escapes_and_real_private_use_characters() {
    let json = r#"{"high":"\uD800","low":"\uDc00","valid":"\uD83D\uDE00","literal":"\\uD800","private":"\uE000\uE001\uDB80\uDC00"}"#;
    let result: Value = serde_json::from_str(&wire(json, json!({}))).unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(
        result["output"],
        concat!(
            "{\n  \"high\": \"\\ud800\",\n  \"low\": \"\\udc00\",\n  \"valid\": \"😀\",\n",
            "  \"literal\": \"\\\\uD800\",\n  \"private\": \"\u{e000}\u{e001}\u{f0000}\"\n}\n"
        )
    );
    assert_eq!(result["baseline"], result["output"]);
}

#[test]
fn preserves_surrogates_in_conflict_paths_values_and_replay() {
    let text = r#"{
      // comment with \ud801
      "agent":{"a\ud800":{"prompt":"legacy \udc00"}},
      "agents":{"a\ud800":{"system":"native"}}
    }"#;
    let id = r#"["agents","a\ud800","system"]"#;
    let discovered = wire(text, json!({}));
    assert!(
        discovered.contains(r#""path":["agents","a\ud800","system"]"#),
        "{discovered}"
    );
    assert!(
        discovered.contains(r#""v1":"legacy \udc00""#),
        "{discovered}"
    );
    let selected = wire(text, json!({id:"v1"}));
    assert!(selected.contains(r#""selected":"v1""#), "{selected}");
    assert!(
        selected.contains(r#"\"system\": \"legacy \\udc00\""#),
        "{selected}"
    );
    assert!(
        selected.contains(r#""code":"comments-dropped""#),
        "{selected}"
    );
}

#[test]
fn malformed_input_diagnostic_keeps_original_column() {
    let result: Value = serde_json::from_str(&wire(r#"{"x":"\uD800", bad}"#, json!({}))).unwrap();
    assert_eq!(result["ok"], false);
    assert_eq!(
        result["errors"][0],
        json!({"message":"InvalidSymbol","line":1,"column":16})
    );
}
