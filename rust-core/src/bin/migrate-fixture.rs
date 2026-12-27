use opencode_migrator_core::migrate_config;
use serde_json::{json, Value};
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .expect("read fixture");
    let request: Value = serde_json::from_str(&input).expect("valid fixture envelope");
    let result = migrate_config(
        request["text"].as_str().unwrap_or(""),
        &request["options"],
        &request["choices"],
    );
    println!(
        "{}",
        serde_json::to_string(&result).unwrap_or_else(|_| json!(null).to_string())
    );
}
