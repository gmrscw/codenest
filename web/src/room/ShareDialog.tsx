import { useNavigate } from "react-router-dom";
import { request, type RoomDetails, type User } from "../api";
import { Avatar, copyText, Dialog, useAction, useToast } from "../ui";

export function ShareDialog(props: {
  room: RoomDetails;
  user: User;
  onChange: (room: RoomDetails) => void;
  onClose: () => void;
}) {
  const { room, user } = props;
  const owner = room.role === "owner";
  const isMember = room.members.some((member) => member.id === user.id);
  const [act, busy] = useAction();
  const toast = useToast();
  const navigate = useNavigate();
  const base = `/rooms/${room.id}`;

  const update = (path: string, method: string, body?: unknown) =>
    act(async () => props.onChange(await request<RoomDetails>(base + path, method, body)));
  const link = room.invite_code
    ? `${location.origin}/join/${room.invite_code}`
    : `${location.origin}/room/${room.id}`;

  return (
    <Dialog title={owner ? "Share and settings" : "People in this room"} onClose={props.onClose}>
      <div className="stack">
        {(owner || room.visibility === "public") && (
          <div className="field">
            <label htmlFor="room-link">{owner ? "Invite link" : "Room link"}</label>
            <div className="row">
              <input id="room-link" readOnly value={link} onFocus={(event) => event.target.select()} />
              <button
                className="primary"
                onClick={() => copyText(link).then(() => toast("Link copied"))}
              >
                Copy link
              </button>
            </div>
            {owner && (
              <div className="row">
                <label className="inline">
                  People who join with it
                  <select
                    value={room.invite_role}
                    disabled={busy}
                    onChange={(event) => update("", "PATCH", { invite_role: event.target.value })}
                  >
                    <option value="editor">can edit</option>
                    <option value="viewer">can view</option>
                  </select>
                </label>
                <span className="spacer" />
                <button className="link" disabled={busy} onClick={() => update("/invite", "POST")}>
                  Replace link
                </button>
              </div>
            )}
          </div>
        )}

        {owner && (
          <div className="row">
            <label className="inline">
              This room is
              <select
                value={room.visibility}
                disabled={busy}
                onChange={(event) => update("", "PATCH", { visibility: event.target.value })}
              >
                <option value="private">private</option>
                <option value="public">public</option>
              </select>
            </label>
            {room.visibility === "public" && (
              <label className="inline">
                and everyone
                <select
                  value={room.public_role}
                  disabled={busy}
                  onChange={(event) => update("", "PATCH", { public_role: event.target.value })}
                >
                  <option value="viewer">can view</option>
                  <option value="editor">can edit</option>
                </select>
              </label>
            )}
          </div>
        )}

        <div className="field">
          <h3>Members</h3>
          <ul className="members">
            {room.members.map((member) => (
              <li key={member.id}>
                <Avatar id={member.id} name={member.name} />
                <span className="member-name">
                  {member.name}
                  {member.id === user.id && " (you)"}
                </span>
                {owner && member.role !== "owner" ? (
                  <>
                    <select
                      aria-label={`Role of ${member.name}`}
                      value={member.role}
                      disabled={busy}
                      onChange={(event) =>
                        update(`/members/${member.id}`, "PATCH", { role: event.target.value })
                      }
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button
                      className="link danger"
                      disabled={busy}
                      onClick={() =>
                        act(async () => {
                          await request(`${base}/members/${member.id}`, "DELETE");
                          props.onChange(await request<RoomDetails>(base));
                        })
                      }
                    >
                      Remove
                    </button>
                  </>
                ) : (
                  <span className="muted role">{member.role}</span>
                )}
              </li>
            ))}
          </ul>
        </div>

        {owner ? (
          <div className="row">
            <form
              className="row grow"
              onSubmit={(event) => {
                event.preventDefault();
                update("", "PATCH", { name: new FormData(event.currentTarget).get("name") });
              }}
            >
              <input name="name" aria-label="Room name" defaultValue={room.name} maxLength={80} required />
              <button disabled={busy}>Rename room</button>
            </form>
            <button
              className="danger"
              disabled={busy}
              onClick={() =>
                confirm(`Delete “${room.name}” with all its files and history? This cannot be undone.`) &&
                act(async () => {
                  await request(base, "DELETE");
                  navigate("/");
                })
              }
            >
              Delete room
            </button>
          </div>
        ) : (
          isMember && (
            <button
              className="danger"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await request(`${base}/members/${user.id}`, "DELETE");
                  navigate("/");
                })
              }
            >
              Leave room
            </button>
          )
        )}
      </div>
    </Dialog>
  );
}
