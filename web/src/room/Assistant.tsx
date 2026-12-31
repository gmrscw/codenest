import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import DOMPurify from "dompurify";
import { SendHorizontal, Square } from "lucide-react";
import { marked } from "marked";
import { askAi, type AiRequest, type AppConfig } from "../api";
import { copyText, IconButton, useToast } from "../ui";

export interface AssistantHandle {
  ask(action: AiRequest["action"]): void;
}

interface Turn {
  role: "user" | "assistant";
  content: string;
  error?: string;
}

const actions = [
  { id: "explain", label: "Explain" },
  { id: "debug", label: "Debug" },
  { id: "improve", label: "Improve" },
  { id: "tests", label: "Write tests" },
] as const;

export function Assistant(props: {
  ref: Ref<AssistantHandle>;
  roomId: string;
  config: AppConfig | null;
  path: string;
  canEdit: boolean;
  getContext: () => { code: string; selection: string; output: string };
  onInsert: (text: string) => void;
  onReplaceFile: (text: string) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController>(null);
  const list = useRef<HTMLDivElement>(null);
  const enabled = props.config?.ai_enabled;

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [turns]);

  async function ask(action: AiRequest["action"], question = "") {
    if (busy || !enabled) return;
    const context = props.getContext();
    const about = context.selection ? `the selection in ${props.path}` : props.path;
    const label = actions.find((item) => item.id === action)?.label;
    const history = turns
      .filter((turn) => turn.content && !turn.error)
      .slice(-12)
      .map(({ role, content }) => ({ role, content: content.slice(0, 30_000) }));

    setTurns((all) => [
      ...all,
      { role: "user", content: label ? `${label}: ${about}` : question },
      { role: "assistant", content: "" },
    ]);
    const updateAnswer = (change: (turn: Turn) => Turn) =>
      setTurns((all) => [...all.slice(0, -1), change(all.at(-1)!)]);

    setBusy(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      await askAi(
        props.roomId,
        {
          action,
          history,
          question,
          path: props.path,
          code: context.code.slice(0, 60_000),
          selection: context.selection.slice(0, 60_000),
          output: action === "debug" || action === "chat" ? context.output.slice(-12_000) : "",
        },
        (text) => updateAnswer((turn) => ({ ...turn, content: turn.content + text })),
        controller.signal,
      );
    } catch (failure) {
      const error = controller.signal.aborted ? "Stopped." : (failure as Error).message;
      updateAnswer((turn) => ({ ...turn, error }));
    } finally {
      setBusy(false);
    }
  }

  useImperativeHandle(props.ref, () => ({ ask: (action) => void ask(action) }));

  function send() {
    const question = draft.trim();
    if (!question || busy) return;
    setDraft("");
    ask("chat", question);
  }

  return (
    <section className="panel side-body" aria-label="AI assistant">
      <div className="chat-list" ref={list} aria-live="polite" aria-busy={busy}>
        {props.config && !enabled && (
          <p className="empty">
            The assistant is off. Add AI_API_KEY to the server's .env file and restart Codenest to
            turn it on.
          </p>
        )}
        {enabled && turns.length === 0 && (
          <p className="empty">
            Ask about the open file, or select some code and pick an action below. Only you can see
            this conversation.
          </p>
        )}
        {turns.map((turn, index) =>
          turn.role === "user" ? (
            <p key={index} className="question">
              {turn.content}
            </p>
          ) : (
            <div key={index} className="answer">
              <Markdown
                text={turn.content}
                canEdit={props.canEdit}
                onInsert={props.onInsert}
                onReplaceFile={props.onReplaceFile}
              />
              {!turn.content && !turn.error && <p className="muted">Thinking</p>}
              {turn.error && <p className="error">{turn.error}</p>}
            </div>
          ),
        )}
      </div>
      <div className="quick-actions">
        {actions.map((action) => (
          <button
            key={action.id}
            className="small"
            disabled={!enabled || busy || !props.path}
            onClick={() => ask(action.id)}
          >
            {action.label}
          </button>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          rows={2}
          maxLength={8000}
          aria-label="Ask the assistant"
          placeholder="Ask about this code"
          value={draft}
          disabled={!enabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        {busy ? (
          <IconButton label="Stop" onClick={() => abort.current?.abort()}>
            <Square size={16} />
          </IconButton>
        ) : (
          <IconButton label="Ask" onClick={send} disabled={!enabled || !draft.trim()}>
            <SendHorizontal size={18} />
          </IconButton>
        )}
      </form>
    </section>
  );
}

function Markdown(props: {
  text: string;
  canEdit: boolean;
  onInsert: (text: string) => void;
  onReplaceFile: (text: string) => void;
}) {
  const toast = useToast();
  return marked.lexer(props.text).map((token, index) => {
    if (token.type === "code") {
      return (
        <figure key={index} className="code-block">
          <pre>{token.text}</pre>
          <figcaption>
            <button
              className="small"
              onClick={() => copyText(token.text).then(() => toast("Copied"))}
            >
              Copy
            </button>
            {props.canEdit && (
              <>
                <button className="small" onClick={() => props.onInsert(token.text)}>
                  Insert at cursor
                </button>
                <button className="small" onClick={() => props.onReplaceFile(token.text)}>
                  Replace file
                </button>
              </>
            )}
          </figcaption>
        </figure>
      );
    }
    // Images are left out: loading one could send project text to another site.
    const html = DOMPurify.sanitize(marked.parser([token]), {
      ALLOWED_TAGS: ["p", "br", "strong", "em", "del", "code", "pre", "ul", "ol", "li", "a", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "hr", "table", "thead", "tbody", "tr", "th", "td"],
      ALLOWED_ATTR: ["href", "start"],
    }).replaceAll("<a ", '<a target="_blank" rel="noopener noreferrer" '); // prettier-ignore
    return <div key={index} dangerouslySetInnerHTML={{ __html: html }} />;
  });
}
