use opencode_migrator_core::migrate_config;
use serde_json::{json, Value};
use std::{
    hint::black_box,
    io::{self, Read},
    time::Instant,
};

fn main() {
    let mut input = String::new();
    io::stdin()
        .read_to_string(&mut input)
        .expect("read fixtures");
    let fixtures: Vec<Value> = serde_json::from_str(&input).expect("fixture array");
    let mut results = Vec::new();
    let options = json!({});
    let choices = json!({});
    for fixture in fixtures {
        let text = fixture["text"].as_str().expect("fixture text");
        for _ in 0..30 {
            black_box(migrate_config(black_box(text), &options, &choices));
        }
        let mut samples = Vec::with_capacity(300);
        for _ in 0..300 {
            let start = Instant::now();
            black_box(migrate_config(black_box(text), &options, &choices));
            samples.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        samples.sort_by(f64::total_cmp);
        results.push(json!({
            "agents": fixture["agents"],
            "bytes": text.len(),
            "medianMs": (samples[149] + samples[150]) / 2.0,
            "p95Ms": samples[284],
            "iterations": 300,
            "warmup": 30
        }));
    }
    println!("{}", json!(results));
}
