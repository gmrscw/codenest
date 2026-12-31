import { useEffect, useRef, useState, type FormEvent } from "react";
import { SendHorizontal } from "lucide-react";
import type { ChatMessage } from "../api";
import { colorFor, IconButton, useAction } from "../ui";

export function Chat(props: {
  messages: ChatMessage[];
  userId: string;
  onSend: (body: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState("");
  const [act, sending] = useAction();
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [props.messages.length]);

  function send(event?: FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || sending) return;
    act(async () => {
      await props.onSend(body);
      setDraft("");
    });
  }

  return (
    <section className="panel side-body" aria-label="Chat">
      <div className="chat-list" ref={list} role="log">
        {props.messages.length === 0 && (
          <p className="empty">No messages yet. Everyone in this room can read what you send.</p>
        )}
        {props.messages.map((message, index) => {
          const previous = props.messages[index - 1];
          const gap = previous && Date.parse(message.created_at) - Date.parse(previous.created_at);
          const continues = previous?.user_id === message.user_id && gap < 300_000;
          return (
            <div key={message.id} className={continues ? "message continues" : "message"}>
              {!continues && (
                <p className="message-head">
                  <strong style={{ color: colorFor(message.user_id) }}>
                    {message.user_id === props.userId ? "You" : message.name}
                  </strong>
                  <time dateTime={message.created_at}>
                    {new Date(message.created_at).toLocaleTimeString([], { timeStyle: "short" })}
                  </time>
                </p>
              )}
              <p className="message-body">{message.body}</p>
            </div>
          );
        })}
      </div>
      <form className="composer" onSubmit={send}>
        <textarea
          rows={2}
          maxLength={2000}
          aria-label="Message"
          placeholder="Message the room"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <IconButton label="Send message" onClick={() => send()} disabled={!draft.trim() || sending}>
          <SendHorizontal size={18} />
        </IconButton>
      </form>
    </section>
  );
}
