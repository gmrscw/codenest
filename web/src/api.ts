export type Role = "owner" | "editor" | "viewer";
export type Visibility = "private" | "public";
export type Language = "python" | "javascript" | "typescript" | "c" | "cpp";

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface RoomSummary {
  id: string;
  name: string;
  language: Language;
  visibility: Visibility;
  owner: string;
  updated_at: string;
  role: Role;
}

export interface RoomDetails extends RoomSummary {
  public_role: "editor" | "viewer";
  members: { id: string; name: string; role: Role }[];
  invite_code?: string;
  invite_role?: "editor" | "viewer";
}

export interface ChatMessage {
  id: string;
  user_id: string;
  name: string;
  body: string;
  created_at: string;
}

export interface VersionSummary {
  id: string;
  label: string;
  kind: "manual" | "auto";
  author: string | null;
  created_at: string;
}

export interface RunResult {
  by: string;
  path: string;
  output: { stream: "stdout" | "stderr"; text: string }[];
  exit_code: number;
  timed_out: boolean;
  out_of_memory: boolean;
  truncated: boolean;
  duration_ms: number;
}

export interface AppConfig {
  ai_enabled: boolean;
  ai_model: string | null;
}

export interface AiRequest {
  action: "chat" | "explain" | "debug" | "improve" | "tests";
  history: { role: "user" | "assistant"; content: string }[];
  question: string;
  path: string;
  code: string;
  selection: string;
  output: string;
}

export const languageNames: Record<Language, string> = {
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  c: "C",
  cpp: "C++",
};

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function send(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("Cannot reach Codenest. Check your connection and try again.", 0);
  }
  if (!response.ok) throw new ApiError(await describe(response), response.status);
  return response;
}

async function describe(response: Response): Promise<string> {
  const detail = await response.json().then(
    (body) => body.detail,
    () => null,
  );
  if (typeof detail === "string") return detail;
  // Validation errors arrive as a list of { loc, msg }.
  if (Array.isArray(detail) && detail[0]) {
    return `Check the ${detail[0].loc.at(-1)}: ${detail[0].msg}`;
  }
  return "Something went wrong on the server. Try again.";
}

export async function request<T = void>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await send(path, method, body);
  return response.status === 204 ? (undefined as T) : response.json();
}

/** Streams the assistant's answer, calling `onText` for each piece. */
export async function askAi(
  roomId: string,
  body: AiRequest,
  onText: (text: string) => void,
  signal: AbortSignal,
): Promise<void> {
  const response = await send(`/rooms/${roomId}/ai`, "POST", body, signal);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new ApiError("The answer was cut off. Try again.", 0);
    buffer += value;
    const events = buffer.split("\n\n");
    buffer = events.pop()!;
    for (const event of events) {
      const data = JSON.parse(event.slice("data: ".length));
      if (data.error) throw new ApiError(data.error, 502);
      if (data.done) return;
      onText(data.text);
    }
  }
}
