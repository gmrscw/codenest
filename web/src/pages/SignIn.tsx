import { useState, type FormEvent } from "react";
import { request, type User } from "../api";
import { Logo } from "../ui";

export function SignIn({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const path = creating ? "/auth/register" : "/auth/login";
      onSignedIn(await request<User>(path, "POST", fields));
    } catch (failure) {
      setError((failure as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <section className="signin-pitch">
        <Logo />
        <h1>Write code together, in the same file</h1>
        <SharedFile />
      </section>
      <form className="signin-form" onSubmit={submit}>
        <h2>{creating ? "Create your account" : "Sign in"}</h2>
        {creating && (
          <label>
            Name
            <input name="name" autoComplete="name" required maxLength={40} />
            <small>Shown next to your cursor</small>
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete={creating ? "new-password" : "current-password"}
            required
            minLength={8}
            maxLength={200}
          />
          {creating && <small>At least 8 characters</small>}
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="primary" disabled={busy}>
          {creating ? "Create account" : "Sign in"}
        </button>
        <button
          type="button"
          className="link"
          onClick={() => {
            setCreating(!creating);
            setError("");
          }}
        >
          {creating ? "I already have an account" : "Create an account"}
        </button>
      </form>
    </main>
  );
}

/** The product in one picture: two people in one file. */
function SharedFile() {
  return (
    <pre className="shared-file" aria-hidden>
      <i>def</i> <b>merge</b>(left, right):{"\n"}
      {"    "}result = []{"\n"}
      {"    "}
      <i>while</i> left <i>and</i> right:{"\n"}
      {"        "}smaller = left <i>if</i> left[0] {"<="} right[0]
      <span className="pretend-cursor" style={{ color: "#f2a65a" }}>
        <span>Meera</span>
      </span>{" "}
      <i>else</i> right{"\n"}
      {"        "}result.append(smaller.pop(0)){"\n"}
      {"    "}
      <i>return</i> result + left + right
      <span className="pretend-cursor" style={{ color: "#8fb8f6" }}>
        <span>Jonas</span>
      </span>
    </pre>
  );
}
