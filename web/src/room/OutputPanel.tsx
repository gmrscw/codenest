import { useState } from "react";
import { Bug } from "lucide-react";
import type { RunResult } from "../api";
import type { RunState } from "./useRoom";

export function runFailed(result: RunResult): boolean {
  return result.exit_code !== 0 || result.timed_out || result.truncated;
}

export function describeRun(result: RunResult): string {
  if (result.truncated) return "Stopped: it printed more than Codenest can show";
  if (result.timed_out) return "Stopped: it ran past the time limit";
  if (result.out_of_memory) return "Stopped: it used too much memory";
  const seconds = (result.duration_ms / 1000).toFixed(1);
  return result.exit_code === 0
    ? `Finished in ${seconds} s`
    : `Ended with exit code ${result.exit_code} after ${seconds} s`;
}

export function OutputPanel(props: {
  run: RunState;
  stdin: string;
  onStdin: (value: string) => void;
  onDebug: () => void;
}) {
  const [tab, setTab] = useState<"output" | "input">("output");
  const { run } = props;
  return (
    <section className="output" aria-label="Output and input">
      <header className="panel-head">
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "output"} onClick={() => setTab("output")}>
            Output
          </button>
          <button role="tab" aria-selected={tab === "input"} onClick={() => setTab("input")}>
            Input
          </button>
        </div>
        {run.status === "done" && runFailed(run.result) && (
          <button className="small" onClick={props.onDebug}>
            <Bug size={15} /> Debug with AI
          </button>
        )}
      </header>
      {tab === "input" ? (
        <textarea
          className="stdin"
          aria-label="Program input"
          placeholder="Text your program reads, one line per prompt. Fill this in before you run it."
          value={props.stdin}
          maxLength={100_000}
          onChange={(event) => props.onStdin(event.target.value)}
          spellCheck={false}
        />
      ) : (
        <Output run={run} />
      )}
    </section>
  );
}

function Output({ run }: { run: RunState }) {
  if (run.status === "idle") {
    return (
      <p className="empty">
        Run a file to see its output here. Everyone in the room sees the same result.
      </p>
    );
  }
  if (run.status === "running") {
    return (
      <p className="empty" role="status">
        {run.by} is running {run.path}
      </p>
    );
  }
  if (run.status === "failed") {
    return (
      <p className="error output-note" role="alert">
        Could not run {run.path}. {run.error}
      </p>
    );
  }
  const { result } = run;
  return (
    <div className="output-body">
      <p className={runFailed(result) ? "run-note run-bad" : "run-note"} role="status">
        {result.path}, run by {result.by}. {describeRun(result)}.
      </p>
      <pre>
        {result.output.map((part, index) => (
          <span key={index} className={part.stream}>
            {part.text}
          </span>
        ))}
      </pre>
      {result.output.length === 0 && <p className="muted">The program printed nothing.</p>}
    </div>
  );
}
