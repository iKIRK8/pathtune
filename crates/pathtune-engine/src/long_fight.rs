use crate::worker::{EngineError, EngineSupervisor};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// Searches for a version of the guided build that lasts as long as the player wants (2.5b). It runs in helper engines, so the
/// player's build stays as it is and usable until they choose the result.
pub struct LongFightSearch {
    root_dir: PathBuf,
    run: Mutex<Option<Arc<Run>>>,
}

/// Different starts matter more than a longer run: one start alone can end at half the damage of another.
const STARTS: usize = 3;
const SECONDS: u64 = 60;

#[derive(Default)]
struct Start {
    progress: f64,
    done: bool,
    result: Option<Value>,
    error: Option<String>,
}

struct Run {
    stop: AtomicBool,
    next: AtomicUsize,
    starts: Mutex<Vec<Start>>,
    /// The build and length searched, and the best result of earlier rounds on the same two.
    input: (String, String),
    round: usize,
    kept: Option<Value>,
}

impl Run {
    fn best(&self) -> Option<Value> {
        let score = |v: &Value| v["score"].as_f64().unwrap_or(f64::MIN);
        let starts = self.starts.lock().unwrap();
        starts.iter().filter_map(|s| s.result.as_ref()).chain(&self.kept).max_by(|a, b| score(a).total_cmp(&score(b))).cloned()
    }

    fn one_start(&self, root: &PathBuf, xml: &str, name: &str, i: usize, seconds: u64, params: &Value) -> Result<Option<Value>, EngineError> {
        let engine = EngineSupervisor::discover(root)?;
        engine.load_xml(xml, name)?;
        engine.long_fight(json!({ "op": "start", "sec": seconds, "seed": self.round * STARTS + i + 1, "targets": params["targets"], "length": params["length"] }))?;
        while !self.stop.load(Ordering::Relaxed) {
            let step = engine.long_fight(json!({ "op": "step" }))?;
            if step["done"] == true {
                return Ok((step["result"]["found"] == true).then(|| step["result"].clone()));
            }
            self.starts.lock().unwrap()[i].progress = step["progress"].as_f64().unwrap_or(0.0);
        }
        Ok(None)
    }
}

impl LongFightSearch {
    pub fn new(root_dir: PathBuf) -> Self {
        Self { root_dir, run: Mutex::new(None) }
    }

    /// `start` (with the gear `targets` and a `length`: short, boss or forever), `status`, `stop` (with `keep`, what was found stays), or `use` to put the best result into the open build.
    pub fn call(&self, main: &EngineSupervisor, params: Value) -> Result<Value, EngineError> {
        match params["op"].as_str().unwrap_or("") {
            "start" => {
                let last = self.stop();
                self.start(main, &params, last)?;
                Ok(self.status())
            }
            "status" => Ok(self.status()),
            "stop" => {
                // The player may stop looking and still want what was found
                let found = params["keep"] == true && self.run.lock().unwrap().as_ref().is_some_and(|r| r.best().is_some());
                if found {
                    if let Some(run) = self.run.lock().unwrap().as_ref() {
                        run.stop.store(true, Ordering::Relaxed);
                    }
                } else {
                    self.stop();
                }
                Ok(self.status())
            }
            "use" => {
                let best = self.run.lock().unwrap().as_ref().and_then(|r| r.best());
                let best = best.ok_or_else(|| EngineError::Lua("There is no build to use yet.".into()))?;
                let snap = main.wizard(json!({
                    "op": "adopt", "xml": best["xml"], "targets": best["targets"], "notables": best["notables"], "supports": best["supports"],
                }))?;
                self.stop();
                Ok(snap)
            }
            other => Err(EngineError::Lua(format!("Unknown search step: {other}"))),
        }
    }

    /// Looking again on the same build and length tries new starts and keeps the best result so far.
    fn start(&self, main: &EngineSupervisor, params: &Value, last: Option<Arc<Run>>) -> Result<(), EngineError> {
        let xml = main.export_xml()?;
        let input = (xml.clone(), params["length"].to_string());
        let last = last.filter(|r| r.input == input);
        let name = main.get_snapshot()?["meta"]["name"].as_str().unwrap_or("Build").to_string();
        let seconds = params["seconds"].as_u64().unwrap_or(SECONDS).clamp(1, 300);
        let run = Arc::new(Run {
            stop: AtomicBool::new(false),
            next: AtomicUsize::new(0),
            starts: Mutex::new((0..STARTS).map(|_| Start::default()).collect()),
            input,
            round: last.as_ref().map_or(0, |r| r.round + 1),
            kept: last.and_then(|r| r.best()),
        });
        // Leaves at least half of the computer to the player
        let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
        for _ in 0..(cores / 2).clamp(1, STARTS) {
            let (run, root, xml, name, params) = (run.clone(), self.root_dir.clone(), xml.clone(), name.clone(), params.clone());
            std::thread::spawn(move || loop {
                let i = run.next.fetch_add(1, Ordering::Relaxed);
                if i >= STARTS || run.stop.load(Ordering::Relaxed) {
                    return;
                }
                let res = run.one_start(&root, &xml, &name, i, seconds, &params);
                let mut starts = run.starts.lock().unwrap();
                starts[i].done = true;
                match res {
                    Ok(found) => starts[i].result = found,
                    Err(e) => {
                        tracing::warn!("Long fight search, start {}: {}", i + 1, e);
                        starts[i].error = Some(e.to_string());
                    }
                }
            });
        }
        *self.run.lock().unwrap() = Some(run);
        Ok(())
    }

    fn stop(&self) -> Option<Arc<Run>> {
        let run = self.run.lock().unwrap().take();
        if let Some(run) = &run {
            run.stop.store(true, Ordering::Relaxed);
        }
        run
    }

    fn status(&self) -> Value {
        let Some(run) = self.run.lock().unwrap().clone() else {
            return json!({ "state": "none" });
        };
        let best = run.best();
        let starts = run.starts.lock().unwrap();
        let finished = starts.iter().filter(|s| s.done).count();
        json!({
            "state": if finished == STARTS || run.stop.load(Ordering::Relaxed) { "done" } else { "running" },
            "starts": STARTS,
            "finished": finished,
            "progress": starts.iter().map(|s| if s.done { 1.0 } else { s.progress }).sum::<f64>() / STARTS as f64,
            "best": best.map(|b| json!({ "measure": b["measure"], "supports": b["supports"] })),
            // Only when nothing worked at all: one failed start does not matter while another one found a build
            "error": if run.kept.is_none() && starts.iter().all(|s| s.error.is_some()) { starts[0].error.clone() } else { None },
        })
    }
}

impl Drop for LongFightSearch {
    fn drop(&mut self) {
        self.stop();
    }
}
