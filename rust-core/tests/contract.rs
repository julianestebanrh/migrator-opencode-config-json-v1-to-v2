use opencode_migrator_core::migrate_config;
use serde_json::{json, Value};

#[test]
fn converts_legacy_permission_in_order() {
    let result = migrate_config(
        r#"{"tools":{"bash":false},"permission":{"bash":"ask"}}"#,
        &json!({}),
        &json!({}),
    );
    assert_eq!(result["ok"], true);
    assert_eq!(result["output"], "{\n  \"permissions\": [\n    {\n      \"action\": \"external_directory\",\n      \"resource\": \"*\",\n      \"effect\": \"ask\"\n    },\n    {\n      \"action\": \"shell\",\n      \"resource\": \"*\",\n      \"effect\": \"ask\"\n    }\n  ]\n}\n");
}

#[test]
fn jsonc_preserves_order_and_js_numbers() {
    let result = migrate_config(
        "{ /* comment */ \"unknown\": {\"10\":1,\"2\":2,\"00\":3,\"4294967294\":4,\"4294967295\":5}, \"numbers\":[-0,1.0,1e22,1e-8,1e-6,1e21,9007199254740993], }",
        &json!({}), &json!({}),
    );
    assert_eq!(result["ok"], true);
    assert_eq!(result["baseline"], "{\n  \"unknown\": {\n    \"2\": 2,\n    \"10\": 1,\n    \"4294967294\": 4,\n    \"00\": 3,\n    \"4294967295\": 5\n  },\n  \"numbers\": [\n    0,\n    1,\n    1e+22,\n    1e-8,\n    0.000001,\n    1e+21,\n    9007199254740992\n  ]\n}\n");
    assert_eq!(result["alreadyCompatible"], true);
    assert_eq!(result["notices"], json!([]));
}

#[test]
fn selected_conflict_reuses_the_discovered_value() {
    let text = r#"{"command":{"foo":{"subtask":"deny","subagent":"legacy"}},"commands":{"foo":{"subagent":2.5}}}"#;
    let initial = migrate_config(text, &json!({}), &json!({}));
    let id = initial["conflicts"][0]["id"].as_str().unwrap();
    let selected = migrate_config(text, &json!({}), &json!({id:"v1"}));
    assert_eq!(selected["conflicts"][0]["selected"], "v1");
    assert_eq!(selected["conflicts"][0]["v1"], "legacy");
    let output: serde_json::Value =
        serde_json::from_str(selected["output"].as_str().unwrap()).unwrap();
    assert_eq!(output["commands"]["foo"]["subagent"], "legacy");
    assert_eq!(selected["baseline"], initial["baseline"]);
}

#[test]
fn errors_report_utf16_columns_and_jsonc_recovery() {
    let result = migrate_config("{\"😎\":1, 42}", &json!({}), &json!({}));
    assert_eq!(result["ok"], false);
    assert_eq!(
        result["errors"],
        json!([
            {"message":"PropertyNameExpected","line":1,"column":10},
            {"message":"ValueExpected","line":1,"column":12}
        ])
    );
}

#[test]
fn migration_is_idempotent_and_keeps_native_permission_precedence() {
    let result = migrate_config(
        r#"{"permission":{"bash":"deny"},"permissions":[{"action":"shell","resource":"*","effect":"ask"}]}"#,
        &json!({}),
        &json!({}),
    );
    let id = result["conflicts"][0]["id"].as_str().unwrap();
    let selected = migrate_config(
        r#"{"permission":{"bash":"deny"},"permissions":[{"action":"shell","resource":"*","effect":"ask"}]}"#,
        &json!({}),
        &json!({id:"v1"}),
    );
    let output = selected["output"].as_str().unwrap();
    let parsed: serde_json::Value = serde_json::from_str(output).unwrap();
    assert_eq!(parsed["permissions"][1]["effect"], "deny");
    let again = migrate_config(output, &json!({}), &json!({}));
    assert_eq!(again["alreadyCompatible"], true);
    assert_eq!(again["output"], selected["output"]);
}

#[test]
fn decimal_ties_follow_ecmascript_rounding() {
    let result = migrate_config(r#"{"number":790826989803463.25}"#, &json!({}), &json!({}));
    assert_eq!(
        result["baseline"],
        "{\n  \"number\": 790826989803463.2\n}\n"
    );
}

#[test]
fn moved_agent_maps_keep_numeric_conflict_order_and_mode_fields() {
    let source = r#"{
        "agent": {
            "z": {"prompt":"legacy z"},
            "10": {"prompt":"legacy ten"},
            "2": {"prompt":"legacy two"}
        },
        "mode": {"2":{"prompt":"mode two","description":"from mode"}},
        "agents": {
            "10":{"system":"native ten"},
            "z":{"system":"native z"},
            "2":{"system":"native two"}
        }
    }"#;
    let opts = json!({"keepExternalDirectoryAsk":false});
    let initial = migrate_config(source, &opts, &json!({}));
    let ids: Vec<_> = initial["conflicts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|conflict| conflict["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        [
            r#"["agents","2","system"]"#,
            r#"["agents","10","system"]"#,
            r#"["agents","z","system"]"#
        ]
    );
    let selected = migrate_config(source, &opts, &json!({(ids[0]):"v1"}));
    let output: Value = serde_json::from_str(selected["output"].as_str().unwrap()).unwrap();
    assert_eq!(output["agents"]["2"]["system"], "legacy two");
    assert_eq!(output["agents"]["2"]["description"], "from mode");
    assert_eq!(output["agents"]["2"]["mode"], "primary");
    assert_eq!(output["agents"]["10"]["system"], "native ten");
    assert_eq!(selected["conflicts"][0]["selected"], "v1");
}
