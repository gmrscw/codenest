import { useEffect, useState, type FormEvent } from "react";
import { Globe, Lock, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { languageNames, request, type RoomSummary, type User } from "../api";
import { Dialog, Logo, timeAgo, useAction } from "../ui";

export function Dashboard({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  const [tab, setTab] = useState<"mine" | "public">("mine");
  const [search, setSearch] = useState("");
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [act] = useAction();
  const navigate = useNavigate();

  useEffect(() => {
    let current = true;
    const path = tab === "mine" ? "/rooms" : `/rooms/public?search=${encodeURIComponent(search)}`;
    const timer = setTimeout(
      () =>
        request<RoomSummary[]>(path).then(
          (list) => current && (setRooms(list), setError("")),
          (failure: Error) => current && setError(failure.message),
        ),
      search ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [tab, search]);

  function show(next: "mine" | "public") {
    if (next === tab) return;
    setTab(next);
    setSearch("");
    setRooms(null);
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("invite")).trim();
    const code = value.split("/").filter(Boolean).at(-1);
    if (code) navigate(`/join/${encodeURIComponent(code)}`);
  }

  return (
    <div className="dashboard">
      <header className="dashboard-head">
        <Logo />
        <span className="spacer" />
        <span className="muted who">{user.name}</span>
        <button onClick={() => act(onSignOut)}>Sign out</button>
      </header>
      <main>
        <div className="dashboard-actions">
          <button className="primary" onClick={() => setCreating(true)}>
            <Plus size={17} /> New room
          </button>
          <form className="join" onSubmit={join}>
            <input name="invite" placeholder="Paste an invite link" aria-label="Invite link" required />
            <button>Join</button>
          </form>
        </div>
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "mine"} onClick={() => show("mine")}>
            Your rooms
          </button>
          <button role="tab" aria-selected={tab === "public"} onClick={() => show("public")}>
            Public rooms
          </button>
        </div>
        {tab === "public" && (
          <input
            className="search"
            type="search"
            placeholder="Search public rooms"
            aria-label="Search public rooms"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        )}
        {error && <p className="error">{error}</p>}
        {!error && !rooms && <p className="muted">Loading rooms</p>}
        {rooms?.length === 0 && (
          <p className="empty">
            {tab === "mine"
              ? "You have no rooms yet. Create one, or join with an invite link."
              : search
                ? "No public room matches this search."
                : "There are no public rooms yet. Make one of yours public to list it here."}
          </p>
        )}
        <ul className="rooms">
          {rooms?.map((room) => (
            <li key={room.id}>
              <Link to={`/room/${room.id}`}>
                {room.visibility === "public" ? (
                  <Globe size={17} aria-label="Public" />
                ) : (
                  <Lock size={17} aria-label="Private" />
                )}
                <span className="room-name">{room.name}</span>
                <span className="room-language">{languageNames[room.language]}</span>
                <span className="room-owner">
                  {room.role === "owner" ? "Yours" : `By ${room.owner}`}
                </span>
                <span className="room-time">{timeAgo(room.updated_at)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
      {creating && <NewRoom onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewRoom({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [act, busy] = useAction();
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    act(async () => {
      const room = await request<RoomSummary>("/rooms", "POST", fields);
      navigate(`/room/${room.id}`);
    });
  }
  return (
    <Dialog title="New room" onClose={onClose}>
      <form className="stack" onSubmit={create}>
        <label>
          Name
          <input name="name" required maxLength={80} autoFocus />
        </label>
        <label>
          Start with
          <select name="language">
            {Object.entries(languageNames).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <small>You can add files in any language later</small>
        </label>
        <fieldset>
          <legend>Who can open it</legend>
          <label className="choice">
            <input type="radio" name="visibility" value="private" defaultChecked />
            <span>
              Private
              <small>Only people you invite</small>
            </span>
          </label>
          <label className="choice">
            <input type="radio" name="visibility" value="public" />
            <span>
              Public
              <small>Listed for everyone here, who can view but not edit</small>
            </span>
          </label>
        </fieldset>
        <button className="primary" disabled={busy}>
          Create room
        </button>
      </form>
    </Dialog>
  );
}
